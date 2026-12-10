import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client, type Pool } from 'pg';
import { startTestDb, testPool, type TestDb } from '../../../tests/db/testdb';
import { resetLedger } from '../../../tests/db/helpers';
import { FileAnchors } from '../ledger/anchors';
import { appendLedger, createAnchor } from '../ledger/ledger';
import { queryAuditLedger } from './service';
import { formatAuditCsv } from './export';
import { assignDeviceTenant, updateDeviceState } from '../admin/devices';
import { assignDeviceBatch } from '../admin/deviceBatch';
import type { SignedIn } from '../auth/sessions';

// The lines of wave 6 on the audit page and in its export (wave 6, §3.1.4, AT-W6-26): one reader for the list,
// the export and the detail page — computed from the chain and the device rows at reading time.
let db!: TestDb;
let owner!: Client;
let pool!: Pool;
type ConsolePrisma = (typeof import('../../lib/prisma'))['prisma'];
let prisma!: ConsolePrisma;
let anchors!: FileAnchors;

beforeAll(async () => {
  db = await startTestDb();
  owner = publicOwner();
  pool = testPool(db.appUrl);
  await owner.connect();
  process.env.APP_DATABASE_URL = db.appUrl;
  ({ prisma } = await import('../../lib/prisma'));
  anchors = new FileAnchors(join(await mkdtemp(join(tmpdir(), 'wartungszentrale-audit-effect-')), 'ankers.jsonl'));
  await anchors.append(await createAnchor(pool, anchors));
});

const publicOwner = (): Client => new Client({ connectionString: db.ownerUrl });

afterAll(async () => {
  await prisma?.$disconnect();
  await Promise.all([owner?.end(), pool?.end()]);
  await db?.stop();
});

beforeEach(async () => {
  await resetLedger(owner);
  await owner.query('TRUNCATE public.device');
  await owner.query("DELETE FROM public.tenant WHERE kind = 'customer'");
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

const me = (role: string): SignedIn =>
  ({ personId: 'p1', name: 'Anna Beispiel', role, sessionId: 's-1', verifiedAt: null });
const ctx = () => ({ prisma, pool, anchors });

const seedTenant = async (): Promise<string> =>
  (await owner.query<{ id: string }>(
    `INSERT INTO public.tenant (kind, name, contract_status) VALUES ('customer', 'Müller GmbH', 'active') RETURNING id`,
  )).rows[0].id;

const UUID = Buffer.from('audit-effect-device-1').toString('base64');
const seedDevice = async (state = 'pending', zone = 'kunden'): Promise<{ id: string; rustdeskId: string; uuid: string }> => {
  const rustdeskId = String(234567890 + (await owner.query('SELECT count(*)::int AS n FROM public.device')).rows[0].n);
  const uuid = Buffer.from(`audit-effect-${rustdeskId}`).toString('base64');
  const { rows } = await owner.query<{ id: string }>(
    `INSERT INTO public.device (rustdesk_id, device_uuid, zone, state, tenant_id, hostname, first_seen_at)
     VALUES ($1, $2, $3, $4, NULL, 'BER-PC-01', now() - interval '1 day') RETURNING id`,
    [rustdeskId, uuid, zone, state],
  );
  return { id: rows[0].id, rustdeskId, uuid };
};

const effectOf = async (filter: Record<string, string>): Promise<(string | null | undefined)[]> =>
  (await queryAuditLedger(pool, { action: 'device_assign', ...filter })).entries.map((e) => e.assignEffectLine);

describe('the lines of wave 6 on the audit page', () => {
  it('contract_aSingleAssignmentSaysWirksamWhileItHolds', async () => {
    const tenantId = await seedTenant();
    const device = await seedDevice();
    await assignDeviceTenant(ctx(), me('owner'), { deviceId: device.id, tenantId });

    const lines = await effectOf({});
    expect(lines).toEqual(['wirksam']);
    // The export carries the line into its wave 6 column.
    const csv = formatAuditCsv((await queryAuditLedger(pool, { action: 'device_assign' })).entries);
    expect(csv).toContain('wirksam');
  });

  it('contract_repeatedAttemptsNameTheirUnattributableShare', async () => {
    const tenantId = await seedTenant();
    const device = await seedDevice();
    // The first attempt stands in the chain but never moved the row (a conflict), so a second attempt later
    // really assigned the device. Which of the two held cannot be proven, and the line says so.
    vi.spyOn(prisma.device, 'updateMany').mockResolvedValue({ count: 0 } as Awaited<ReturnType<typeof prisma.device.updateMany>>);
    await assignDeviceBatch(ctx(), me('owner'), { tenantId, deviceIds: [device.id] });
    vi.restoreAllMocks();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await assignDeviceTenant(ctx(), me('owner'), { deviceId: device.id, tenantId });

    const lines = await effectOf({});
    expect(lines).toEqual([
      'einer von 2 Versuchen mit demselben Mandanten; welcher gewirkt hat, ist nicht belegbar',
      'einer von 2 Versuchen mit demselben Mandanten; welcher gewirkt hat, ist nicht belegbar',
    ]);
  });

  it('contract_aWaitingAndAGoneDeviceSayWhatStands', async () => {
    const tenantId = await seedTenant();
    const waiting = await seedDevice();
    const moved = await seedDevice();
    // Both entries stand in the chain; afterwards one device waits again and the other went to the internal
    // tenant: the lines of the old entries say so, word for word.
    await assignDeviceBatch(ctx(), me('owner'), { tenantId, deviceIds: [waiting.id, moved.id] });
    await owner.query(`UPDATE public.device SET state = 'pending', tenant_id = NULL WHERE id = $1`, [waiting.id]);
    await owner.query(`UPDATE public.device SET tenant_id = (SELECT id FROM public.tenant WHERE kind = 'internal') WHERE id = $1`, [moved.id]);

    const lines = await effectOf({});
    // Newest entry first: the page reads the chain backwards.
    expect(lines).toEqual([
      'nicht wirksam – Gerät gehört inzwischen einem anderen Mandanten',
      'nicht wirksam – Gerät wartet noch',
    ]);

  });

  it('contract_theBatchLineSaysItsPositionAndTheDisableKeepsNoLines', async () => {
    const tenantId = await seedTenant();
    const device = await seedDevice();
    const outcome = await assignDeviceBatch(ctx(), me('owner'), { tenantId, deviceIds: [device.id] });
    await updateDeviceState(ctx(), me('owner'), { deviceId: device.id, state: 'disabled' });

    const page = await queryAuditLedger(pool, { action: 'device_assign' });
    expect(page.entries).toHaveLength(1);
    expect(page.entries[0].assignBatchLine).toBe('Teil einer Sammelzuordnung (Position 1 von 1)');
    expect(page.entries[0].assignEffectLine).toBe('wirksam');
    // The disable and its entry know the lines of wave 6 not: the rule belongs to the assignments.
    const disable = await queryAuditLedger(pool, { action: 'device_disable' });
    expect(disable.entries[0].assignBatchLine ?? null).toBeNull();
    expect(disable.entries[0].assignEffectLine ?? null).toBeNull();
    expect(outcome.batchId).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('contract_theBatchFilterFindsExactlyTheEntriesOfOneBatch', async () => {
    const tenantId = await seedTenant();
    const a = await seedDevice();
    const b = await seedDevice();
    const first = await assignDeviceBatch(ctx(), me('owner'), { tenantId, deviceIds: [a.id, b.id] });
    // The first device waits again, so a second batch really assigns it once.
    await owner.query(`UPDATE public.device SET state = 'pending', tenant_id = NULL WHERE id = $1`, [a.id]);
    const second = await assignDeviceBatch(ctx(), me('owner'), { tenantId, deviceIds: [a.id] });

    const page = await queryAuditLedger(pool, { batch: first.batchId });
    expect(page.entries.map((e) => e.assignBatchLine)).toEqual([
      'Teil einer Sammelzuordnung (Position 2 von 2)',
      'Teil einer Sammelzuordnung (Position 1 von 2)',
    ]);
    expect(page.totalMatched).toBe(2);
    const single = await queryAuditLedger(pool, { batch: second.batchId });
    expect(single.totalMatched).toBe(1);
    expect(single.entries[0].assignBatchLine).toBe('Teil einer Sammelzuordnung (Position 1 von 1)');
  });

  it('contract_theExactTripleFindsTheAdminEntryAndTheReport', async () => {
    const tenantId = await seedTenant();
    const device = await seedDevice();
    await assignDeviceTenant(ctx(), me('owner'), { deviceId: device.id, tenantId });
    // A report of the device carries the triple in its reported and observed part, written through the
    // real append path so the chain stays whole.
    await appendLedger(pool, { kind: 'SESSION', payload: {
      type: 'heartbeat',
      reported: { id: device.rustdeskId, uuid: device.uuid },
      observed: { zone: 'kunden', address_changed: 'true' },
    } }, anchors);

    const exact = await queryAuditLedger(pool, { device: device.rustdeskId, uuid: device.uuid, zone: 'kunden' });
    expect(exact.totalMatched).toBe(2);
    // Without all three names the filter stays the broad substring of before.
    const onlyDevice = await queryAuditLedger(pool, { device: '234' });
    expect(onlyDevice.totalMatched).toBe(2);
    const tripleMismatch = await queryAuditLedger(pool, { device: '234567890', uuid: UUID, zone: 'intern' });
    expect(tripleMismatch.totalMatched).toBe(0);
  });
});

