
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client, type Pool } from 'pg';
import { startTestDb, testPool, type TestDb } from '../../../tests/db/testdb';
import { refusedBy, resetLedger } from '../../../tests/db/helpers';
import { FileAnchors } from '../ledger/anchors';
import { appendLedger, createAnchor, verifyLedger } from '../ledger/ledger';
import { queryAuditLedger } from '../audit/service';
import { exportAuditLedger } from '../audit/export';
import { actionName } from '../../app/audit/auditLabels';
import { Refused } from '../auth/route';
import type { SignedIn } from '../auth/sessions';
import { assignDeviceTenant, updateDeviceState } from '../admin/devices';
import { AdminError } from './admin';
import { deviceUnassign } from '../../cli/device';
import { unassignDeviceTenant } from '../admin/deviceUnassign';

import { listSessions } from './sessions';
import { UNASSIGN_GUARD_SENTENCE, deviceHasConnectionEvidence } from './unassignRule';

// The unassignment on the database (wave 7, §4.4): the order of its steps, the guard that holds before the
// chain is touched, the entry, the races of the row, and what the command line reads back. The route of the
// console — roles, sign-in and step-up freshness — stands in unassign-route.db.test.ts beside this file.

let db!: TestDb;
let owner!: Client;
let pool!: Pool;
type ConsolePrisma = (typeof import('../../lib/prisma'))['prisma'];
let prisma!: ConsolePrisma;
let anchors!: FileAnchors;
let dir!: string;
let postConn!: (request: Request) => Promise<Response>;
let counter = 0;

beforeAll(async () => {
  db = await startTestDb();
  owner = new Client({ connectionString: db.ownerUrl });
  await owner.connect();
  // The set of the process is made at the first import: the variables stand before it. The origin is the one
  // the console routes compare the Origin header against; the route tests hand no Origin, which is fine here.
  process.env.APP_DATABASE_URL = db.appUrl;
  process.env.DEVICE_ZONES = 'wartung.test=kunden';
  process.env.ADDRESS_TAG_KEY = 'schluessel-der-anhaenge-mit-32-zeichen';
  process.env.CONSOLE_ORIGIN = 'https://wartung.test';
  dir = await mkdtemp(join(tmpdir(), 'wartungszentrale-unassign-'));
  process.env.ANCHOR_FILE = join(dir, 'ankers.jsonl');
  pool = testPool(db.appUrl);
  ({ prisma } = await import('../../lib/prisma'));
  anchors = new FileAnchors(process.env.ANCHOR_FILE);
  // The anchor of the rollout on the empty chain: after every reset it still holds.
  await anchors.append(await createAnchor(pool, anchors));
  postConn = (await import('../../app/api/audit/conn/route')).POST;
});

afterAll(async () => {
  await prisma?.$disconnect();
  await Promise.all([owner?.end(), pool?.end()]);
  await db?.stop();
  await rm(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  await resetLedger(owner);
  await owner.query('TRUNCATE device');
  await owner.query("DELETE FROM tenant WHERE kind = 'customer'");
  await owner.query('TRUNCATE public.console_session, public.person CASCADE');
  // The endpoint counts its skipped reports out loud.
  vi.spyOn(console, 'info').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

const me = (verifiedAt: Date | null = new Date('2026-12-01T10:00:00Z')): SignedIn =>
  ({ personId: 'p-1', name: 'Anna Beispiel', role: 'owner', sessionId: 's-1', verifiedAt });
const ctx = () => ({ prisma, pool, anchors });

// The race spies pass the call through to the real updateMany after their own competing action. The bound
// Prisma method is generic, so the through type names exactly the one call the unassign makes.
type UnassignMany = (
  args: { where: { id: string; state: string }; data: { tenant_id: null; state: string } },
) => Promise<{ count: number }>;
const realUnassignMany = (): UnassignMany =>
  prisma.device.updateMany.bind(prisma.device) as unknown as UnassignMany;
const seedTenant = async (name = 'Müller GmbH'): Promise<string> =>
  (await owner.query<{ id: string }>(
    "INSERT INTO tenant (kind, name, contract_status) VALUES ('customer', $1, 'active') RETURNING id", [name],
  )).rows[0].id;

type Seeded = { state?: string; zone?: 'kunden' | 'intern'; tenantId?: string | null; rid?: string };
// A row as an assignment leaves it, with its own RustDesk ID per call. The triple comes back, because the
// guard and the sessions read the device by it.
const seedDevice = async (opts: Seeded = {}) => {
  counter += 1;
  const rid = opts.rid ?? String(700000000 + counter);
  const uuid = Buffer.from(`uuid-zurueck-${counter}`).toString('base64');
  const { rows } = await owner.query<{ id: string; rustdesk_id: string; device_uuid: string; zone: 'kunden' | 'intern' }>(
    `INSERT INTO device (rustdesk_id, device_uuid, zone, state, tenant_id, hostname, first_seen_at)
     VALUES ($1, $2, $3, $4, $5, $6, now() - interval '1 day')
     RETURNING id, rustdesk_id, device_uuid, zone`,
    [rid, uuid, opts.zone ?? 'kunden', opts.state ?? 'active', opts.tenantId ?? null, `PC-${counter}`],
  );
  return rows[0];
};

// What the endpoint of the connection stores (features/devices/endpoints.ts): the device's part, and the
// zone of the report as it was seen. Direct appends keep the tests of the guard independent of the endpoint.
const observedOf = (device: { zone: string }) => ({
  zone: device.zone, device_state: 'active', received_at: new Date().toISOString(),
  address_tag: '0123456789abcdef', address_changed: false,
});
const appendConnection = (
  device: { rustdesk_id: string; device_uuid: string; zone: 'kunden' | 'intern' },
  action: 'new' | 'close' | 'sync', connId: string | null, nonce: string,
) =>
  appendLedger(pool, {
    kind: 'SESSION',
    payload: {
      type: 'connection',
      reported: {
        id: device.rustdesk_id, uuid: device.device_uuid, session_id: '0', nonce, action,
        ...(connId === null ? {} : { conn_id: connId }),
      },
      observed: observedOf(device),
    },
  }, anchors);
const appendOther = (device: { rustdesk_id: string; device_uuid: string; zone: 'kunden' | 'intern' }) => Promise.all([
  // A file report, an alarm and a heartbeat that changed its address: the wide guard would hold on them.
  appendLedger(pool, { kind: 'SESSION', payload: { type: 'file', reported: { id: device.rustdesk_id, uuid: device.device_uuid, conn_id: '31', nonce: 'aa51', peer_id: 'gegend Stelle 1', type: 'upload' }, observed: observedOf(device) } }, anchors),
  appendLedger(pool, { kind: 'SESSION', payload: { type: 'alarm', reported: { id: device.rustdesk_id, uuid: device.device_uuid, conn_id: '31', nonce: 'bb61', typ: 'screen' }, observed: observedOf(device) } }, anchors),
  appendLedger(pool, { kind: 'SESSION', payload: { type: 'heartbeat', reported: { id: device.rustdesk_id, uuid: device.device_uuid }, observed: { ...observedOf(device), address_changed: true } } }, anchors),
]);

const headCount = async (): Promise<number> =>
  (await pool.query<{ n: number }>('SELECT count(*)::int AS n FROM public.ledger_entry')).rows[0].n;
const rowOf = async (id: string) => prisma.device.findUniqueOrThrow({ where: { id } });

// The connection endpoint of the tests: the report of the device, as the client sends it behind the proxy.
const sendConn = (device: { rustdesk_id: string; device_uuid: string }, nonce: string) =>
  postConn(new Request('https://wartung.test/api/audit/conn', {
    method: 'POST',
    headers: { host: 'wartung.test', 'content-type': 'application/json', 'x-real-ip': '203.0.113.10' },
    body: JSON.stringify({ action: 'new', conn_id: 853, id: device.rustdesk_id, uuid: device.device_uuid, ip: '203.0.113.10', nonce, session_id: 0 }),
  }));

describe('the steps of the web path', () => {
  it('writeTheEntryFirstAndThenMoveTheRow (AT-W7-12)', async () => {
    const tenantId = await seedTenant();
    const device = await seedDevice({ tenantId });
    const result = await unassignDeviceTenant(ctx(), me(), { deviceId: device.id });
    expect(result).toEqual({ ledgerSeq: '1', deviceId: device.id, previousTenantId: tenantId, state: 'pending' });
    expect(await rowOf(device.id)).toMatchObject({ state: 'pending', tenant_id: null });
    const { rows } = await pool.query<{ art: string; nutzlast: Record<string, unknown> }>(
      'SELECT art, nutzlast FROM public.ledger_entry WHERE seq = 1',
    );
    expect(rows).toEqual([{
      art: 'ADMIN',
      nutzlast: {
        type: 'device_unassign',
        device: { id: device.id, rustdesk_id: device.rustdesk_id, device_uuid: device.device_uuid, zone: 'kunden' },
        tenant: { id: tenantId, name: 'Müller GmbH', kind: 'customer' },
        previous_state: 'active',
        by: 'Anna Beispiel', by_id: 'p-1', by_role: 'owner', os_user: null, verified_at: '2026-12-01T10:00:00.000Z',
      },
    }]);
    expect(await verifyLedger(pool)).toEqual({ ok: true, checked: 1 });
  });

  it('liftTheLockWithTheAssignmentFromADisabledDevice (LR-3)', async () => {
    const tenantId = await seedTenant();
    const device = await seedDevice({ state: 'disabled', tenantId });
    await unassignDeviceTenant(ctx(), me(), { deviceId: device.id });
    expect(await rowOf(device.id)).toMatchObject({ state: 'pending', tenant_id: null });
    const { rows } = await pool.query<{ previous_state: string }>(
      "SELECT nutzlast->>'previous_state' AS previous_state FROM public.ledger_entry",
    );
    expect(rows[0].previous_state).toBe('disabled');
  });

  it('refuseAMissingTenantRowWith404AndWriteNothing (AT-W7-29, LR-10)', async () => {
    const tenantId = await seedTenant();
    const device = await seedDevice({ tenantId });
    // The tenant row disappears underneath the device (the key rule forbids that path, a hand-edit can do
    // it anyway): the window drops the foreign key, deletes the row and brings the key back NOT VALID, so
    // every later write is guarded again while this reference stays dangling.
    await owner.query('BEGIN');
    await owner.query('ALTER TABLE device DROP CONSTRAINT device_tenant_id_fkey');
    await owner.query('DELETE FROM tenant WHERE id = $1', [tenantId]);
    await owner.query(
      'ALTER TABLE device ADD CONSTRAINT device_tenant_id_fkey ' +
      'FOREIGN KEY (tenant_id) REFERENCES tenant (id) ON DELETE RESTRICT NOT VALID',
    );
    await owner.query('COMMIT');
    const error = (await refusedBy(unassignDeviceTenant(ctx(), me(), { deviceId: device.id }))) as Refused;
    expect([error.status, error.message]).toEqual([404,
      'Der Mandant dieses Geräts wurde nicht gefunden. Ohne ihn kann die Rücknahme ihren Eintrag nicht schreiben.']);
    expect(await headCount()).toBe(0);
    expect(await rowOf(device.id)).toMatchObject({ state: 'active', tenant_id: tenantId });
  });
});

describe('the chain guard (§4.2)', () => {
  it('refusesWhenAConnectionReportStandsInTheChainAndWritesNoEntry (AT-W7-9, AT-W7-11)', async () => {
    const tenantId = await seedTenant();
    const device = await seedDevice({ tenantId });
    await appendConnection(device, 'new', '853', '5e01');
    await appendConnection(device, 'close', '853', '5e02');
    const error = await refusedBy(unassignDeviceTenant(ctx(), me(), { deviceId: device.id }));
    expect(error).toBeInstanceOf(Refused);
    expect(error.message).toBe(UNASSIGN_GUARD_SENTENCE);
    // The refusal happens before the append: the chain keeps only the two reports.
    expect(await headCount()).toBe(2);
    expect(await rowOf(device.id)).toMatchObject({ state: 'active', tenant_id: tenantId });
  });

  it('letsFileAlarmAndAddressEntriesThrough (AT-W7-10)', async () => {
    const tenantId = await seedTenant();
    const device = await seedDevice({ tenantId });
    await appendOther(device);
    expect(await deviceHasConnectionEvidence(pool, device)).toBe(false);
    const result = await unassignDeviceTenant(ctx(), me(), { deviceId: device.id });
    expect(result).toMatchObject({ ledgerSeq: '4', state: 'pending' });
    expect(await rowOf(device.id)).toMatchObject({ state: 'pending', tenant_id: null });
  });

  it('ignoresConnectionReportsWithoutNewCloseOrWithoutConnId (B7-01)', async () => {
    const tenantId = await seedTenant();
    const device = await seedDevice({ tenantId });
    // One report whose action is none of new/close, and one whose connection has no id: the view reads
    // neither, so the guard — clause for clause the view — must not hold on them either.
    await appendConnection(device, 'sync', '853', '5e03');
    await appendConnection(device, 'new', null, '5e04');
    expect(await deviceHasConnectionEvidence(pool, device)).toBe(false);
    const result = await unassignDeviceTenant(ctx(), me(), { deviceId: device.id });
    expect(result).toMatchObject({ ledgerSeq: '3', state: 'pending' });
  });

  it('feedsTheTypeListOfTheChainItself (AT-W7-13)', async () => {
    const tenantId = await seedTenant();
    const device = await seedDevice({ tenantId });
    await unassignDeviceTenant(ctx(), me(), { deviceId: device.id });
    const { rows } = await pool.query<{ type: string }>(
      "SELECT type FROM public.ledger_action_type WHERE type = 'device_unassign'",
    );
    expect(rows).toHaveLength(1);
  });

  it('showsItsEffectInAuditListAndExport (AT-W7-14, AT-W7-15)', async () => {
    const tenantId = await seedTenant();
    const device = await seedDevice({ tenantId });
    await unassignDeviceTenant(ctx(), me(), { deviceId: device.id });
    expect(actionName('device_unassign')).toBe('Zuordnung zurückgenommen');
    const page = await queryAuditLedger(pool, { limit: 25 });
    expect(page.distinctActions).toContain('device_unassign');
    expect(page.entries.find((e) => e.actionType === 'device_unassign')?.assignEffectLine)
      .toBe('wirksam – die Zeile ist wartend ohne Mandant');
    const out = await exportAuditLedger({ pool, anchors }, me(), { limit: 500 }, 'csv');
    expect(out.body).toContain('device_unassign');
    expect(out.body).toContain('wirksam – die Zeile ist wartend ohne Mandant');
    // After the row was assigned again, the same entry reads as not effective — the mirror of the assignment.
    await assignDeviceTenant(ctx(), me(), { deviceId: device.id, tenantId });
    const again = await queryAuditLedger(pool, { limit: 25 });
    expect(again.entries.find((e) => e.actionType === 'device_unassign')?.assignEffectLine)
      .toBe('nicht wirksam – Gerät ist inzwischen wieder zugeordnet');
  });
});

describe('the races of the row (LR-4)', () => {
  it('answer409AndNameTheEntryWhenTheRowWasLockedInTheWindow (AT-W7-17)', async () => {
    const tenantId = await seedTenant();
    const device = await seedDevice({ tenantId });
    const real = realUnassignMany();
    // Between the entry and the guarded change, a lock of the row wins the race.
    const spy = vi.spyOn(prisma.device, 'updateMany').mockImplementation((async (args: Parameters<UnassignMany>[0]) => {
      // The competing state change calls this very method; unmock first so it does not re-enter the spy.
      spy.mockRestore();
      await updateDeviceState(ctx(), me(), { deviceId: device.id, state: 'disabled' });
      return real(args);
    }) as unknown as typeof prisma.device.updateMany);
    const error = (await refusedBy(unassignDeviceTenant(ctx(), me(), { deviceId: device.id }))) as Refused;
    spy.mockRestore();
    expect([error.status, error.message]).toEqual([409, 'Das Gerät wurde inzwischen verändert. Ihr Versuch steht als Eintrag #1.']);
    // The winner keeps the row: locked, and still with its tenant.
    expect(await rowOf(device.id)).toMatchObject({ state: 'disabled', tenant_id: tenantId });
    expect(await verifyLedger(pool)).toEqual({ ok: true, checked: 2 });
  });

  it('answer409WhenATwinUnassignWonTheRow (AT-W7-18)', async () => {
    const tenantId = await seedTenant();
    const device = await seedDevice({ tenantId });
    const real = realUnassignMany();
    const spy = vi.spyOn(prisma.device, 'updateMany').mockImplementation((async (args: Parameters<UnassignMany>[0]) => {
      // The twin took the row while this attempt stood in the chain.
      await pool.query('UPDATE device SET tenant_id = NULL, state = $1 WHERE id = $2', ['pending', device.id]);
      return real(args);
    }) as unknown as typeof prisma.device.updateMany);
    const error = (await refusedBy(unassignDeviceTenant(ctx(), me(), { deviceId: device.id }))) as Refused;
    spy.mockRestore();
    expect([error.status, error.message]).toEqual([409, 'Das Gerät wurde inzwischen verändert. Ihr Versuch steht als Eintrag #1.']);
    expect(await rowOf(device.id)).toMatchObject({ state: 'pending', tenant_id: null });
    expect(await headCount()).toBe(1);
  });

  it('answer409WhenTheRowWasFreedInTheWindow (AT-W7-16)', async () => {
    const tenantId = await seedTenant();
    const device = await seedDevice({ state: 'disabled', tenantId });
    const real = realUnassignMany();
    const spy = vi.spyOn(prisma.device, 'updateMany').mockImplementation((async (args: Parameters<UnassignMany>[0]) => {
      // The competing state change calls this very method; unmock first so it does not re-enter the spy.
      spy.mockRestore();
      await updateDeviceState(ctx(), me(), { deviceId: device.id, state: 'active' });
      return real(args);
    }) as unknown as typeof prisma.device.updateMany);
    const error = (await refusedBy(unassignDeviceTenant(ctx(), me(), { deviceId: device.id }))) as Refused;
    spy.mockRestore();
    expect([error.status, error.message]).toEqual([409, 'Das Gerät wurde inzwischen verändert. Ihr Versuch steht als Eintrag #1.']);
    expect(await rowOf(device.id)).toMatchObject({ state: 'active', tenant_id: tenantId });
  });
});

describe('the in-flight window (§4.9, E7)', () => {
  it('keepsTheOrderReconstructableMisAttributesTheSessionThenBlocksForever (AT-W7-26)', async () => {
    const tenantA = await seedTenant('Haus Alt');
    const tenantB = await seedTenant('Haus Neu');
    const device = await seedDevice({ tenantId: tenantA });
    const first = await unassignDeviceTenant(ctx(), me(), { deviceId: device.id });
    expect(first).toMatchObject({ ledgerSeq: '1', previousTenantId: tenantA, state: 'pending' });
    // The report that was in flight lands after the row changed: a waiting device appends nothing.
    expect((await sendConn(device, '00000000-0000-4000-8000-0000000085f1')).status).toBe(200);
    expect(await headCount()).toBe(1);
    // The free row is assigned again — an ordinary assignment, and the chain keeps the order.
    const assigned = await assignDeviceTenant(ctx(), me(), { deviceId: device.id, tenantId: tenantB });
    expect(assigned).toMatchObject({ ledgerSeq: '2' });
    // Now the report hangs at the endpoint again: the row is active. The session stands in the chain, and the
    // view reads its tenant through the row — the new one, although the session began under the old.
    expect((await sendConn(device, '00000000-0000-4000-8000-0000000085f2')).status).toBe(200);
    expect(await headCount()).toBe(3);
    const sessions = await listSessions(pool, {
      rustdeskId: device.rustdesk_id, zone: device.zone, deviceUuid: device.device_uuid, limit: 10,
    });
    expect(sessions.rows).toHaveLength(1);
    expect((await rowOf(device.id)).tenant_id).toBe(tenantB);
    // The guard holds for good: the mis-attributed session can never be taken back into a waiting row.
    const error = await refusedBy(unassignDeviceTenant(ctx(), me(), { deviceId: device.id }));
    expect(error.message).toBe(UNASSIGN_GUARD_SENTENCE);
    // The order stands in the entry numbers, readable by everyone who reads the chain.
    const kinds = await pool.query<{ seq: number; typ: string }>(
      "SELECT seq::int AS seq, coalesce(nutzlast->>'type', art) AS typ FROM public.ledger_entry ORDER BY seq",
    );
    expect(kinds.rows.map((r) => [r.seq, r.typ]))
      .toEqual([[1, 'device_unassign'], [2, 'device_assign'], [3, 'connection']]);
  });

  it('losesTheHistoricalRowsInGuardAndViewTogetherWhenATripleFieldMoves (AT-W7-31)', async () => {
    const tenantId = await seedTenant();
    const device = await seedDevice({ tenantId });
    await appendConnection(device, 'new', '853', '5e05');
    await appendConnection(device, 'close', '853', '5e06');
    // A second session of the same device: the view holds one row per session, not one per report.
    await appendConnection(device, 'new', '854', '5e07');
    expect(await deviceHasConnectionEvidence(pool, device)).toBe(true);
    const before = await listSessions(pool, {
      rustdeskId: device.rustdesk_id, zone: device.zone, deviceUuid: device.device_uuid, limit: 10,
    });
    expect(before.rows).toHaveLength(2);
    // The hand-edit of one triple field (LR-10 family): the reports keep their own zone, the row moves.
    await owner.query("UPDATE device SET zone = 'intern' WHERE id = $1", [device.id]);
    const moved = await rowOf(device.id);
    expect(await deviceHasConnectionEvidence(pool, moved)).toBe(false);
    const after = await listSessions(pool, {
      rustdeskId: moved.rustdesk_id, zone: moved.zone as 'kunden' | 'intern', deviceUuid: moved.device_uuid, limit: 10,
    });
    expect(after.rows).toHaveLength(0);
    // The rows themselves are not gone: both readers lost the same ones, together.
    const kept = (await pool.query<{ n: number }>(
      "SELECT count(*)::int AS n FROM public.verbindung WHERE rustdesk_id = $1 AND zone = 'kunden'",
      [device.rustdesk_id],
    )).rows[0].n;
    expect(kept).toBe(2);
  });
});

describe('the command line (§4.7)', () => {
  const actor = { by: 'Operator', osUser: 'admin_user' };

  it('takesTheAssignmentBackAndSaysSoInOneLine', async () => {
    const tenantId = await seedTenant();
    const device = await seedDevice({ tenantId });
    const line = await deviceUnassign({ pool, prisma }, { rustdeskId: device.rustdesk_id, uuidPrefix: '' }, actor, anchors);
    expect(line).toContain('Zuordnung zurückgenommen');
    expect(line).toContain('wartet wieder ohne Kunden');
    expect(line).toContain('Eintrag 1 in der Protokollkette.');
    expect(await rowOf(device.id)).toMatchObject({ state: 'pending', tenant_id: null });
  });

  it('tellsAmbiguousDevicesApartAndDemandsTheUuidBeginning (LR-7)', async () => {
    await seedTenant();
    const a = await seedDevice();
    const b = await seedDevice({ rid: a.rustdesk_id });
    const error = await refusedBy(deviceUnassign({ pool, prisma }, { rustdeskId: a.rustdesk_id, uuidPrefix: '' }, actor, anchors));
    expect(error).toBeInstanceOf(AdminError);
    expect(error.message).toContain(`nennt 2 Geräte ([${a.device_uuid.slice(0, 12)}], [${b.device_uuid.slice(0, 12)}])`);
    expect(error.message).toContain('Den Anfang der UUID mit --uuid angeben.');
    expect(await headCount()).toBe(0);
  });

  it('refusesAnUnknownIdAndAnUnmatchedUuidBeginning', async () => {
    await seedTenant();
    const device = await seedDevice();
    const unknown = await refusedBy(deviceUnassign({ pool, prisma }, { rustdeskId: '999999999', uuidPrefix: '' }, actor, anchors));
    expect(unknown.message).toBe('Es gibt kein Gerät mit der RustDesk-ID [999999999].');
    const unmatched = await refusedBy(
      deviceUnassign({ pool, prisma }, { rustdeskId: device.rustdesk_id, uuidPrefix: 'MTAw' }, actor, anchors),
    );
    expect(unmatched.message).toBe(
      `Kein Gerät mit der RustDesk-ID [${device.rustdesk_id}] beginnt mit diesem UUID-Anfang.`);
    expect(await headCount()).toBe(0);
  });
});
