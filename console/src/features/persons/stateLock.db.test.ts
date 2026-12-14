import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { PrismaPg } from '@prisma/adapter-pg';
import { Client, type Pool } from 'pg';
import { PrismaClient } from '../../generated/prisma/client';
import { resetLedger, rolledOut, type Anchors } from '../../../tests/db/helpers';
import { makeSsoContext, signInThroughIdp } from '../../../tests/db/sso-harness';
import { startTestDb, testPool, type TestDb } from '../../../tests/db/testdb';
import { queryAuditLedger } from '../audit/service';
import { setPersonState } from './admin';
import type { Carrier } from './entry';

// The person lock on the command line (SPEC_WALL, the lock of a person): locking and releasing a person waits for
// the lock the console takes, reads the state under it and changes the row only while it shows the state the
// command saw. The command line took no lock before: a sign-in that opened its session in the moment of the lock
// could keep it open on a person who is locked.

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
  await owner.query('TRUNCATE public.sso_identity, public.console_session, public.passkey, public.invitation, public.recovery_code, public.person');
});

const context = () => makeSsoContext({ pool, prisma, anchors });

const makePerson = (name: string, role = 'technician', state = 'active') =>
  prisma.person.create({ data: { name, role, state, created_at: new Date() } });

const makePasskey = (personId: string) =>
  prisma.passkey.create({
    data: {
      person_id: personId,
      credential_id: randomBytes(16).toString('base64url'),
      public_key: 'cHJ1ZWZ1bmc',
      counter: BigInt(3),
      device_type: 'singleDevice',
      backed_up: false,
      created_at: new Date(),
    },
  });

const makeLink = (personId: string, subject: string) =>
  prisma.sso_identity.create({
    data: {
      person_id: personId,
      provider: 'Microsoft Entra ID',
      issuer: 'https://idp.corp.test/v2.0',
      external_subject: subject,
      email: 'clara@corp.test',
      mapped_groups: '["Wartung-Admins"]',
      created_at: new Date(),
    },
  });

const openSessionRow = (personId: string) =>
  prisma.console_session.create({
    data: { person_id: personId, token_hash: randomBytes(32).toString('hex'), created_at: new Date(), last_seen_at: new Date() },
  });

// Who carries the change on the command line: --by named an admin.
const commandCarrier = (person: { id: string; name: string }): Carrier =>
  ({ byId: person.id, by: person.name, byRole: 'admin', osUser: null, verifiedAt: new Date() });

// A client that holds the lock of the person while it decides. Everyone else who takes the same lock provably waits.
async function holdPersonLock(personId: string): Promise<Client> {
  const holder = new Client({ connectionString: db.appUrl });
  await holder.connect();
  await holder.query('BEGIN');
  await holder.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`sso-link:${personId}`]);
  return holder;
}

// Waits until `count` sessions ask for an advisory lock that they do not hold: the only such sessions in these
// tests are the command and the sign-in that started in between.
async function waitForAdvisoryWaiters(count: number): Promise<void> {
  for (let i = 0; i < 240; i += 1) {
    const { rows } = await owner.query<{ waiting: string }>(
      "SELECT count(*)::text AS waiting FROM pg_locks WHERE locktype = 'advisory' AND NOT granted",
    );
    if (Number(rows[0].waiting) >= count) return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error(`the command never asked for the person lock (${count} expected)`);
}

const sessionsOf = (personId: string) => prisma.console_session.findMany({ where: { person_id: personId } });
const stateOf = async (personId: string): Promise<string> =>
  (await prisma.person.findUniqueOrThrow({ where: { id: personId } })).state;

it('waitsForTheLockOfThePersonToLockAndToReleaseIt', async () => {
  const admin = await makePerson('Admin Person', 'admin');
  const target = await makePerson('Ziel Person');
  await openSessionRow(target.id);
  await makePasskey(target.id);

  const first = await holdPersonLock(target.id);
  try {
    const disabling = setPersonState({ pool, prisma }, { personId: target.id, state: 'disabled' }, commandCarrier(admin), anchors);
    await waitForAdvisoryWaiters(1);
    await first.query('COMMIT');
    expect((await disabling).state).toBe('disabled');
  } finally {
    await first.end().catch(() => {});
  }
  expect(await stateOf(target.id)).toBe('disabled');
  // The session open before the lock ends with the lock.
  for (const session of await sessionsOf(target.id)) expect(session.ended_at).not.toBeNull();
  // The entry of the chain names how many sessions the lock ended, as the entry of the console does.
  expect((await queryAuditLedger(pool, { action: 'person_disable' })).entries[0].payload.sessions_ended).toBe(1);

  const second = await holdPersonLock(target.id);
  try {
    const releasing = setPersonState({ pool, prisma }, { personId: target.id, state: 'active' }, commandCarrier(admin), anchors);
    await waitForAdvisoryWaiters(1);
    await second.query('COMMIT');
    expect((await releasing).state).toBe('active');
  } finally {
    await second.end().catch(() => {});
  }
  expect(await stateOf(target.id)).toBe('active');
});

it('readsTheStateUnderTheLockAndYieldsToTheLockThatWon', async () => {
  const admin = await makePerson('Admin Person', 'admin');
  const target = await makePerson('Ziel Person');
  const holder = await holdPersonLock(target.id);
  try {
    const disabling = setPersonState({ pool, prisma }, { personId: target.id, state: 'disabled' }, commandCarrier(admin), anchors);
    await waitForAdvisoryWaiters(1);
    // The holder of the lock is the console, locking the person in this very moment.
    await holder.query("UPDATE person SET state = 'disabled' WHERE id = $1", [target.id]);
    await holder.query('COMMIT');
    await expect(disabling).rejects.toThrow('„Ziel Person“ ist bereits gesperrt.');
  } finally {
    await holder.end().catch(() => {});
  }
  // The chain carries the lock of the winner alone.
  expect((await queryAuditLedger(pool, { action: 'person_disable' })).entries).toHaveLength(0);
});

it('racesTheDisableAgainstTheDomainLoginWithOnlyOneOutcome', async () => {
  const ctx = context();
  const admin = await makePerson('Admin Person', 'admin');
  const target = await makePerson('Ziel Person');
  await makeLink(target.id, 'sub-rennen');
  const holder = await holdPersonLock(target.id);
  // Both are caught where they start: should the test fail while the holder still holds the lock, the sign-in
  // gives up on it after its lock timeout and rejects into a promise nobody awaits.
  const callback = signInThroughIdp(ctx, 'sub-rennen').catch((error: unknown) => error);
  const disabling = setPersonState({ pool, prisma }, { personId: target.id, state: 'disabled' }, commandCarrier(admin), anchors)
    .catch((error: unknown) => error);
  try {
    await waitForAdvisoryWaiters(1);
    // Both ask for the lock of the person while the holder decides: the proof that the command takes the lock of the sign-in.
    await waitForAdvisoryWaiters(2);
    await holder.query('COMMIT');
    const [login, disabled] = await Promise.all([callback, disabling]);
    expect(login).toBeInstanceOf(Response);
    expect(disabled).toMatchObject({ id: target.id, state: 'disabled' });
    // The login either came first (then the lock ended the session it opened) or the lock came first (then the
    // login was turned away). No third outcome.
    const sessions = await sessionsOf(target.id);
    const logins = (await queryAuditLedger(pool, { action: 'sso_login' })).entries;
    if (sessions.length > 0) {
      expect(sessions).toHaveLength(1);
      expect(logins).toHaveLength(1);
    } else {
      expect(logins).toHaveLength(0);
    }
    for (const session of sessions) expect(session.ended_at).not.toBeNull();
    expect(await stateOf(target.id)).toBe('disabled');
  } finally {
    await holder.end().catch(() => {});
  }
});
