import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { PrismaPg } from '@prisma/adapter-pg';
import { Client, type Pool } from 'pg';
import { PrismaClient } from '../../generated/prisma/client';
import { refusedBy, resetLedger, rolledOut, type Anchors } from '../../../tests/db/helpers';
import { makeSsoContext } from '../../../tests/db/sso-harness';
import { startTestDb, testPool, type TestDb } from '../../../tests/db/testdb';
import { Refused } from '../auth/route';
import type { SignedIn } from '../auth/sessions';
import { AdminError, setDeviceState } from '../devices/admin';
import { updateDeviceState } from './devices';

// A device without a tenant does not get locked (devices/lockRule.ts): locked, it would have no way back — the
// release needs a tenant, the unassignment refuses a row without one. Mostly that is a waiting device, because an
// assignment sets the tenant and the active state together; the rule reads the tenant of the row and not its state.
// The devices page offers no lock for such a row. The rule of the console and of the command line is the same, and
// a refusal writes nothing to the chain.

const SENTENCE =
  'Das Gerät ist wartend. Ein wartendes Gerät lässt sich nicht sperren: Ohne Mandant könnte es nicht wieder freigegeben werden. Erst einen Mandanten zuordnen, dann sperren.';
// A row that names a state the console writes only with a tenant, without one: no step leaves such a row, and the
// schema does not forbid it.
const WITHOUT_TENANT = (state: string) =>
  `Das Gerät gehört keinem Mandanten (Zustand „${state}“) und lässt sich deshalb nicht sperren: Ohne Mandant könnte es nicht wieder freigegeben werden.`;
const DEVICE = { rustdeskId: '410200777', uuid: 'd2FydGVuZGUtdXVpZA==' };

let db!: TestDb;
let owner!: Client;
let pool!: Pool;
let prisma!: PrismaClient;
let anchors!: Anchors;

beforeAll(async () => {
  db = await startTestDb();
  owner = new Client({ connectionString: db.ownerUrl });
  pool = testPool(db.appUrl);
  prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: db.appUrl }) });
  await owner.connect();
  anchors = await rolledOut(pool);
});

afterAll(async () => {
  await prisma?.$disconnect();
  await pool?.end();
  await owner?.end();
  await db?.stop();
});

beforeEach(async () => {
  await resetLedger(owner);
  await owner.query('TRUNCATE public.device');
});

// The console acts as an owner whose decision is fresh; these tests say nothing about roles and sessions.
const me: SignedIn = { personId: '7a1f0c2e-5b3d-4e6f-8a9b-0c1d2e3f4a5b', name: 'Anna Beispiel', role: 'owner', sessionId: 's-1', verifiedAt: new Date() };
const commandLine = { by: 'Anna Beispiel', osUser: 'anna' };

// A row in the state given, with a tenant or without: the first report of a device leaves it waiting without one.
const deviceRow = async (state: 'pending' | 'active', tenantId: string | null = null): Promise<string> => {
  const { rows } = await owner.query<{ id: string }>(
    `INSERT INTO device (rustdesk_id, device_uuid, zone, state, tenant_id, hostname, first_seen_at)
     VALUES ($1, $2, 'kunden', $3, $4, 'GERAET-01', now() - interval '1 day') RETURNING id`,
    [DEVICE.rustdeskId, DEVICE.uuid, state, tenantId],
  );
  return rows[0].id;
};
const customer = async (): Promise<string> =>
  (await owner.query<{ id: string }>(
    `INSERT INTO tenant (kind, name, contract_status) VALUES ('customer', 'Haus Nord', 'active') RETURNING id`,
  )).rows[0].id;
const stateOf = async (): Promise<string> =>
  (await owner.query<{ state: string }>('SELECT state FROM public.device')).rows[0].state;
const entries = async (): Promise<number> =>
  (await pool.query<{ n: number }>('SELECT count(*)::int AS n FROM public.ledger_entry')).rows[0].n;

// The lock on both ways: the devices page calls the console, the command line calls its own function.
const lockOnThePage = (deviceId: string) =>
  updateDeviceState(makeSsoContext({ pool, prisma, anchors }), me, { deviceId, state: 'disabled' });
const lockOnTheCommandLine = () =>
  setDeviceState({ pool, prisma }, { rustdeskId: DEVICE.rustdeskId, uuidPrefix: 'd2Fy', state: 'disabled' }, commandLine, anchors);

it('theConsoleRefusesToLockADeviceThatWaitsAndWritesNoEntry', async () => {
  const id = await deviceRow('pending');
  const error = (await refusedBy(lockOnThePage(id))) as Refused;
  expect(error).toBeInstanceOf(Refused);
  expect([error.status, error.message]).toEqual([400, SENTENCE]);
  expect(await stateOf()).toBe('pending');
  expect(await entries()).toBe(0);
});

it('theCommandLineRefusesItWithTheSameSentence', async () => {
  await deviceRow('pending');
  const error = await refusedBy(lockOnTheCommandLine());
  expect(error).toBeInstanceOf(AdminError);
  expect((error as AdminError).message).toBe(SENTENCE);
  expect(await stateOf()).toBe('pending');
  expect(await entries()).toBe(0);
});

// The rule reads the tenant of the row and not its state: a freed device whose row names no tenant has no way
// back from a lock either, whatever its state says.
it('theConsoleRefusesAFreedDeviceWhoseRowNamesNoTenant', async () => {
  const id = await deviceRow('active');
  const error = (await refusedBy(lockOnThePage(id))) as Refused;
  expect(error).toBeInstanceOf(Refused);
  expect([error.status, error.message]).toEqual([400, WITHOUT_TENANT('active')]);
  expect(await stateOf()).toBe('active');
  expect(await entries()).toBe(0);
});

it('theCommandLineRefusesAFreedDeviceWithoutATenantWithTheSameSentence', async () => {
  await deviceRow('active');
  const error = await refusedBy(lockOnTheCommandLine());
  expect(error).toBeInstanceOf(AdminError);
  expect((error as AdminError).message).toBe(WITHOUT_TENANT('active'));
  expect(await stateOf()).toBe('active');
  expect(await entries()).toBe(0);
});

// And the other way round: a waiting device that names a tenant has the way back, so the lock takes it.
it('theConsoleLocksADeviceThatWaitsAndNamesATenant', async () => {
  const id = await deviceRow('pending', await customer());
  expect((await lockOnThePage(id)).state).toBe('disabled');
  expect(await stateOf()).toBe('disabled');
  expect(await entries()).toBe(1);
});

it('theCommandLineLocksItByTheSameRule', async () => {
  await deviceRow('pending', await customer());
  expect((await lockOnTheCommandLine()).device.state).toBe('disabled');
  expect(await stateOf()).toBe('disabled');
  expect(await entries()).toBe(1);
});
