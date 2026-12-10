import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client, type Pool } from 'pg';
import { startTestDb, testPool, type TestDb } from '../../../tests/db/testdb';
import { resetLedger } from '../../../tests/db/helpers';
import { FileAnchors } from '../ledger/anchors';
import { createAnchor } from '../ledger/ledger';
import { NOT_SIGNED_IN, NEEDS_CONFIRMATION } from '../auth/route';
import { openSession } from '../auth/sessions';

// The route of the console for the unassignment (wave 7, §4.7): who may ask it at all — the roles, the
// sign-in, the step-up freshness — and the answer it gives once the service lets the step through. The
// service itself, its guard and its races stand in unassign.db.test.ts beside this file.
const state = vi.hoisted(() => ({ cookie: null as string | null }));
vi.mock('next/headers', () => ({
  headers: async () => new Headers(state.cookie === null ? {} : { cookie: state.cookie }),
}));

let db!: TestDb;
let owner!: Client;
let pool!: Pool;
type ConsolePrisma = (typeof import('../../lib/prisma'))['prisma'];
let prisma!: ConsolePrisma;
let anchors!: FileAnchors;
let dir!: string;
let postDevices!: (request: Request) => Promise<Response>;
let counter = 0;

beforeAll(async () => {
  db = await startTestDb();
  owner = new Client({ connectionString: db.ownerUrl });
  await owner.connect();
  // The set of the process is made at the first import: the variables stand before it. The origin is the one
  // the console routes compare the Origin header against; the tests hand no Origin, which is fine here.
  process.env.APP_DATABASE_URL = db.appUrl;
  process.env.DEVICE_ZONES = 'wartung.test=kunden';
  process.env.ADDRESS_TAG_KEY = 'schluessel-der-anhaenge-mit-32-zeichen';
  process.env.CONSOLE_ORIGIN = 'https://wartung.test';
  dir = await mkdtemp(join(tmpdir(), 'wartungszentrale-unassign-route-'));
  process.env.ANCHOR_FILE = join(dir, 'ankers.jsonl');
  pool = testPool(db.appUrl);
  ({ prisma } = await import('../../lib/prisma'));
  anchors = new FileAnchors(process.env.ANCHOR_FILE);
  // The anchor of the rollout on the empty chain: after every reset it still holds.
  await anchors.append(await createAnchor(pool, anchors));
  postDevices = (await import('../../app/api/admin/devices/route')).POST;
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
  persons.clear();
  personSeq = 0;
  state.cookie = null;
  // The route speaks its refusals on error.
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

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

const headCount = async (): Promise<number> =>
  (await pool.query<{ n: number }>('SELECT count(*)::int AS n FROM public.ledger_entry')).rows[0].n;
const rowOf = (id: string) => prisma.device.findUniqueOrThrow({ where: { id } });

let personSeq = 0;
// One person per role: the key rule holds only one owner, so a second session of a role reuses the person.
const persons = new Map<string, string>();
// A session of the console for the role the test needs: fresh, without confirmation, or gone stale.
const sessionFor = async (role: string, fresh: boolean | 'stale'): Promise<void> => {
  let personId = persons.get(role);
  if (personId === undefined) {
    const person = await prisma.person.create({ data: { name: `Rolle ${role} ${++personSeq}`, role, state: 'active', created_at: new Date() } });
    personId = person.id;
    persons.set(role, personId);
  }
  const { token } = await openSession({ prisma }, personId, null, new Date(), fresh === true);
  if (fresh === 'stale') {
    // Three hours back, not five minutes plus one: the generated client reads a timestamptz shifted by the
    // host's zone (dev boxes on Europe/Berlin add an hour), and the value must end past the five-minute
    // window whatever the zone of the machine is.
    await owner.query("UPDATE console_session SET verified_at = now() - interval '3 hours'");
  }
  state.cookie = `__Host-wartung=${token}`;
};
const postDevicesBody = (body: unknown): Promise<Response> =>
  postDevices(new Request('https://wartung.test/api/admin/devices', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  }));

describe('the route of the console', () => {
  it('refusesTheRolesThatMayNotChange (AT-W7-1)', async () => {
    const device = await seedDevice({ tenantId: await seedTenant() });
    for (const role of ['auditor', 'observer', 'technician']) {
      await sessionFor(role, true);
      const res = await postDevicesBody({ action: 'unassign', deviceId: device.id });
      expect([res.status, (await res.json() as { error: string }).error])
        .toEqual([403, 'Dafür ist die Rolle Eigentümer oder Admin nötig.']);
    }
    expect(await headCount()).toBe(0);
    expect(await rowOf(device.id)).toMatchObject({ state: 'active', tenant_id: expect.any(String) });
  });

  it('answers401ToTheUnsignedAndNamesNeitherRoleNorDevice (AT-W7-2)', async () => {
    const device = await seedDevice({ tenantId: await seedTenant() });
    state.cookie = null;
    const res = await postDevicesBody({ action: 'unassign', deviceId: device.id });
    expect([res.status, (await res.json() as { error: string }).error]).toEqual([401, NOT_SIGNED_IN]);
    expect(await headCount()).toBe(0);
    expect(await rowOf(device.id)).toMatchObject({ state: 'active', tenant_id: expect.any(String) });
  });

  it('demandsAFreshConfirmationLikeEveryCriticalStep (AT-W7-30)', async () => {
    const device = await seedDevice({ tenantId: await seedTenant() });
    await sessionFor('owner', false);
    const unconfirmed = await postDevicesBody({ action: 'unassign', deviceId: device.id });
    expect([unconfirmed.status, await unconfirmed.json()])
      .toEqual([403, { error: NEEDS_CONFIRMATION, code: 'confirmation_required' }]);
    await sessionFor('owner', 'stale');
    const stale = await postDevicesBody({ action: 'unassign', deviceId: device.id });
    expect(stale.status).toBe(403);
    expect((await stale.json() as { code: string }).code).toBe('confirmation_required');
    expect(await headCount()).toBe(0);
  });

  it('letsAFreshOwnerThroughTheGuard (AT-W7-30 Falsifikation)', async () => {
    await sessionFor('owner', true);
    const res = await postDevicesBody({ action: 'unassign', deviceId: '018c2d5e-1111-7000-8000-000000000001' });
    expect([res.status, (await res.json() as { error: string }).error]).toEqual([404, 'Dieses Gerät wurde nicht gefunden.']);
  });

  it('answersTheContractOfTheStep (AT-W7-8)', async () => {
    const tenantId = await seedTenant();
    const device = await seedDevice({ tenantId });
    await sessionFor('owner', true);
    const res = await postDevicesBody({ action: 'unassign', deviceId: device.id });
    expect([res.status, await res.json()])
      .toEqual([200, { ok: true, ledgerSeq: '1', deviceId: device.id, previousTenantId: tenantId, state: 'pending' }]);
    expect(await rowOf(device.id)).toMatchObject({ state: 'pending', tenant_id: null });
  });
});
