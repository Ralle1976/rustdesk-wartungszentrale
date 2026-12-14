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

// A waiting device has no tenant. Locked, it would have no way back: the release needs a tenant, and the
// unassignment refuses a row without one. The devices page offers no lock for a waiting device. The rule of the
// console and of the command line is the same, and a refusal writes nothing to the chain.

const SENTENCE =
  'Das Gerät ist wartend. Ein wartendes Gerät lässt sich nicht sperren: Ohne Mandant könnte es nicht wieder freigegeben werden. Erst einen Mandanten zuordnen, dann sperren.';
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

// A row as the first report of a device leaves it: waiting, without a tenant.
const waitingDevice = async (): Promise<string> => {
  const { rows } = await owner.query<{ id: string }>(
    `INSERT INTO device (rustdesk_id, device_uuid, zone, state, hostname, first_seen_at)
     VALUES ($1, $2, 'kunden', 'pending', 'WARTE-01', now() - interval '1 day') RETURNING id`,
    [DEVICE.rustdeskId, DEVICE.uuid],
  );
  return rows[0].id;
};
const stateOf = async (): Promise<string> =>
  (await owner.query<{ state: string }>('SELECT state FROM public.device')).rows[0].state;
const entries = async (): Promise<number> =>
  (await pool.query<{ n: number }>('SELECT count(*)::int AS n FROM public.ledger_entry')).rows[0].n;

it('theConsoleRefusesToLockADeviceThatWaitsAndWritesNoEntry', async () => {
  const id = await waitingDevice();
  const error = (await refusedBy(
    updateDeviceState(makeSsoContext({ pool, prisma, anchors }), me, { deviceId: id, state: 'disabled' }),
  )) as Refused;
  expect(error).toBeInstanceOf(Refused);
  expect([error.status, error.message]).toEqual([400, SENTENCE]);
  expect(await stateOf()).toBe('pending');
  expect(await entries()).toBe(0);
});

it('theCommandLineRefusesItWithTheSameSentence', async () => {
  await waitingDevice();
  const error = await refusedBy(
    setDeviceState({ pool, prisma }, { rustdeskId: DEVICE.rustdeskId, uuidPrefix: 'd2Fy', state: 'disabled' }, commandLine, anchors),
  );
  expect(error).toBeInstanceOf(AdminError);
  expect((error as AdminError).message).toBe(SENTENCE);
  expect(await stateOf()).toBe('pending');
  expect(await entries()).toBe(0);
});
