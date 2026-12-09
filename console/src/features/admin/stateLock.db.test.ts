import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { PrismaPg } from '@prisma/adapter-pg';
import { Client, type Pool } from 'pg';
import { PrismaClient } from '../../generated/prisma/client';
import { rolledOut, resetLedger, type Anchors } from '../../../tests/db/helpers';
import { makeSsoContext, signInThroughIdp } from '../../../tests/db/sso-harness';
import { startTestDb, testPool, type TestDb } from '../../../tests/db/testdb';
import { queryAuditLedger } from '../audit/service';
import { FLOW_COOKIE, type SignedIn } from '../auth/sessions';
import { beginSignIn, finishSignIn } from '../auth/sign-in';
import { Refused } from '../auth/route';
import { changeUserState, resetUserPasskeys } from './userState';

// The assertion succeeds with a stub: the rule under test is the person lock, not the cryptography of the answer.
// The cryptography belongs to the end-to-end tests.
vi.mock('../auth/webauthn', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../auth/webauthn')>();
  return {
    ...actual,
    verifyAssertion: async () => ({
      credentialId: 'key-under-test',
      newCounter: 7,
      flags: { credentialDeviceType: 'singleDevice', credentialBackedUp: false },
    }),
  };
});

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
  await owner.query('TRUNCATE public.sso_identity, public.console_session, public.passkey, public.invitation, public.recovery_code, public.person, public.device');
});

const context = () => makeSsoContext({ pool, prisma, anchors });

const actor = (person: { id: string; name: string }, role = 'admin'): SignedIn => ({
  personId: person.id,
  role,
  name: person.name,
  sessionId: 'session-1',
  verifiedAt: new Date(),
});

const makePerson = (name: string, state = 'active') =>
  prisma.person.create({ data: { name, role: 'technician', state, created_at: new Date() } });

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
    data: {
      person_id: personId,
      token_hash: randomBytes(32).toString('hex'),
      created_at: new Date(),
      last_seen_at: new Date(),
    },
  });

// A client that holds the lock of the person while it decides. Everyone else who takes the same lock provably waits.
async function holdPersonLock(personId: string): Promise<Client> {
  const holder = new Client({ connectionString: db.appUrl });
  await holder.connect();
  await holder.query('BEGIN');
  await holder.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`sso-link:${personId}`]);
  return holder;
}

// Waits until some session asks for an advisory lock that it does not hold: the only such session in these tests is
// the action or the sign-in that started in between.
async function waitForAdvisoryWaiter(): Promise<void> {
  for (let i = 0; i < 240; i += 1) {
    const { rows } = await owner.query<{ waiting: string }>(
      "SELECT count(*)::text AS waiting FROM pg_locks WHERE locktype = 'advisory' AND NOT granted",
    );
    if (Number(rows[0].waiting) > 0) return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error('the action never waited for the person lock');
}

function request(path: string, body: unknown | null, cookie: string | null): Request {
  return new Request(`http://localhost:3100${path}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-real-ip': '203.0.113.7',
      ...(cookie === null ? {} : { cookie }),
    },
    body: body === null ? undefined : JSON.stringify(body),
  });
}

function flowCookieOf(response: Response): string {
  const match = (response.headers.get('set-cookie') ?? '').match(new RegExp(`${FLOW_COOKIE}=([0-9a-f]{32})`));
  expect(match, 'the answer carries the cookie of the flow').not.toBeNull();
  return `${FLOW_COOKIE}=${match![1]}`;
}

// One passkey sign-in whose assertion verifies: begin and answer in one go.
async function signIn(ctx: ReturnType<typeof context>, credentialId: string): Promise<Response> {
  const begun = await beginSignIn(request('/anmeldung/options', null, null), ctx);
  return finishSignIn(request('/anmeldung/verify', { id: credentialId, response: {} }, flowCookieOf(begun)), ctx);
}

it('waitsForTheLockOfThePersonWhileItDecides', async () => {
  const ctx = context();
  const admin = await makePerson('Admin Person');
  const target = await makePerson('Ziel Person');
  const holder = await holdPersonLock(target.id);
  try {
    const disabling = changeUserState(ctx, actor(admin), { personId: target.id, state: 'disabled' });
    await waitForAdvisoryWaiter();
    await holder.query('COMMIT');
    const done = await disabling;
    expect(done.state).toBe('disabled');
    expect((await prisma.person.findUniqueOrThrow({ where: { id: target.id } })).state).toBe('disabled');
  } finally {
    await holder.end().catch(() => {});
  }
});

it('namesTheSessionsALockEndedInTheChain', async () => {
  const ctx = context();
  const admin = await makePerson('Admin Person');
  const target = await makePerson('Ziel Person');
  await openSessionRow(target.id);
  await openSessionRow(target.id);
  const done = await changeUserState(ctx, actor(admin), { personId: target.id, state: 'disabled' });
  expect(done.state).toBe('disabled');
  // The count is read under the lock, so it names every session the lock ended.
  const entry = (await queryAuditLedger(pool, { action: 'person_disable' })).entries[0];
  expect(entry.payload).toMatchObject({ sessions_ended: 2 });
  const sessions = await prisma.console_session.findMany({ where: { person_id: target.id } });
  expect(sessions).toHaveLength(2);
  for (const session of sessions) expect(session.ended_at).not.toBeNull();
});

it('racesTheDisableAgainstTheDomainLoginWithOnlyOneOutcome', async () => {
  const ctx = context();
  const admin = await makePerson('Admin Person');
  const target = await makePerson('Ziel Person');
  await makeLink(target.id, 'sub-rennen');
  const holder = await holdPersonLock(target.id);
  try {
    const callback = signInThroughIdp(ctx, 'sub-rennen');
    await waitForAdvisoryWaiter();
    const disabling = changeUserState(ctx, actor(admin), { personId: target.id, state: 'disabled' });
    await holder.query('COMMIT');
    const [login, disabled] = await Promise.allSettled([callback, disabling]);
    expect(login.status).toBe('fulfilled');
    expect(disabled.status).toBe('fulfilled');
    // The login either came first (then the lock ended exactly the session it opened) or the lock came first (then
    // the login was turned away). No third outcome.
    const sessions = await prisma.console_session.findMany({ where: { person_id: target.id } });
    const logins = (await queryAuditLedger(pool, { action: 'sso_login' })).entries;
    if (sessions.length > 0) {
      expect(logins).toHaveLength(1);
      const locked = (await queryAuditLedger(pool, { action: 'person_disable' })).entries[0];
      expect(locked.payload).toMatchObject({ sessions_ended: 1 });
    } else {
      expect(logins).toHaveLength(0);
    }
    for (const session of sessions) expect(session.ended_at).not.toBeNull();
  } finally {
    await holder.end().catch(() => {});
  }
  expect((await prisma.person.findUniqueOrThrow({ where: { id: target.id } })).state).toBe('disabled');
});

it('countsTheDeadEndAgainUnderTheLock', async () => {
  const ctx = context();
  const admin = await makePerson('Admin Person');
  const target = await makePerson('Ziel Person');
  const key = await makePasskey(target.id);
  await changeUserState(ctx, actor(admin), { personId: target.id, state: 'disabled' });
  const holder = await holdPersonLock(target.id);
  try {
    const enabling = changeUserState(ctx, actor(target), { personId: target.id, state: 'active' });
    await waitForAdvisoryWaiter();
    // A writer outside the console revokes the last key while the enabling waits: the counts it read before the
    // lock are stale, the counts under the lock see the empty account.
    await prisma.passkey.update({ where: { id: key.id }, data: { revoked_at: new Date() } });
    await holder.query('COMMIT');
    await expect(enabling).rejects.toBeInstanceOf(Refused);
  } finally {
    await holder.end().catch(() => {});
  }
  expect((await prisma.person.findUniqueOrThrow({ where: { id: target.id } })).state).toBe('disabled');
});

it('turnsAwayASignInWhoseKeyWasRevokedWhileItWaited', async () => {
  const ctx = context();
  const who = await makePerson('Ziel Person');
  const key = await makePasskey(who.id);
  const holder = await holdPersonLock(who.id);
  try {
    const signingIn = signIn(ctx, key.credential_id);
    await waitForAdvisoryWaiter();
    // The reset commits in exactly the window the lock has to close: after the sign-in read the key, before it
    // decides. It writes the column directly; the console's own action is covered by the reset test below.
    await prisma.passkey.update({ where: { id: key.id }, data: { revoked_at: new Date() } });
    await holder.query('COMMIT');
    // The refused sign-in answers like a wrong signature.
    await expect(signingIn).rejects.toBeInstanceOf(Refused);
    // Nothing moved: the counter stays, and no session was opened.
    expect((await prisma.passkey.findUniqueOrThrow({ where: { id: key.id } })).counter).toBe(3n);
    expect(await prisma.console_session.count()).toBe(0);
  } finally {
    await holder.end().catch(() => {});
  }
});

it('endsTheSessionTheSignInOpenedWhenTheResetRacesIt', async () => {
  const ctx = context();
  const admin = await makePerson('Admin Person');
  const who = await makePerson('Ziel Person');
  const key = await makePasskey(who.id);
  const holder = await holdPersonLock(who.id);
  try {
    const signingIn = signIn(ctx, key.credential_id);
    await waitForAdvisoryWaiter();
    const resetting = resetUserPasskeys(ctx, actor(admin), { personId: who.id });
    await holder.query('COMMIT');
    const [login, reset] = await Promise.allSettled([signingIn, resetting]);
    expect(reset.status).toBe('fulfilled');
    // The sign-in either won the lock (then the reset ended exactly the session it opened and its count names the
    // key) or lost it (then it read its key as revoked and opened nothing). PostgreSQL grants a waited lock about in
    // order, so in practice the sign-in wins; the other outcome is tolerated here, not assumed away.
    const sessions = await prisma.console_session.findMany({ where: { person_id: who.id } });
    if (login.status === 'fulfilled') {
      expect(reset.status === 'fulfilled' ? reset.value.revoked : null).toBe(1);
      expect(sessions).toHaveLength(1);
      expect(sessions[0].ended_at).not.toBeNull();
    } else {
      expect(sessions).toHaveLength(0);
      expect(login.status === 'rejected' ? login.reason : null).toBeInstanceOf(Refused);
      expect((await prisma.passkey.findUniqueOrThrow({ where: { id: key.id } })).revoked_at).not.toBeNull();
    }
  } finally {
    await holder.end().catch(() => {});
  }
  expect(await prisma.console_session.count({ where: { ended_at: null } })).toBe(0);
});

it('runsTheDisableThroughOneChainConnection', async () => {
  const admin = await makePerson('Admin Person');
  const target = await makePerson('Ziel Person');
  await openSessionRow(target.id);
  // One connection for the chain: the person lock hangs on the transaction, not on this pool, so the ledger append
  // still gets its connection. A lock held on a pool connection would wait here for a second one and time out.
  const narrowPool = testPool(db.appUrl, 1);
  try {
    const narrow = makeSsoContext({ pool: narrowPool, prisma, anchors });
    const done = await changeUserState(narrow, actor(admin), { personId: target.id, state: 'disabled' });
    expect(done.state).toBe('disabled');
  } finally {
    await narrowPool.end();
  }
  expect(await prisma.console_session.count({ where: { person_id: target.id, ended_at: null } })).toBe(0);
});
