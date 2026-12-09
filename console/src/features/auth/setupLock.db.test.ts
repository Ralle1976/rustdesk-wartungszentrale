import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { PrismaPg } from '@prisma/adapter-pg';
import { Client, type Pool } from 'pg';
import { PrismaClient } from '../../generated/prisma/client';
import { queryAuditLedger } from '../audit/service';
import { changeUserState } from '../admin/userState';
import { changeUserRole } from '../admin/userActions';
import { resetLedger, rolledOut, type Anchors } from '../../../tests/db/helpers';
import { makeSsoContext } from '../../../tests/db/sso-harness';
import { startTestDb, testPool, type TestDb } from '../../../tests/db/testdb';
import type { Context } from './context';
import { HARDWARE_KEY_NEEDED, Refused, WORD_UNUSABLE } from './route';
import type { SignedIn } from './sessions';
import { COOKIE, FLOW_COOKIE } from './sessions';
import { hashSecret } from './secrets';
import { beginSetup, finishSetup } from './setup';

// The WebAuthn answer of a real authenticator belongs to the end-to-end tests; here the answer verifies, and the
// rule under test is the person lock of the setup: the wait, the two race directions, and the word used once.
const keys = vi.hoisted(() => ({ next: 0, bound: true }));
vi.mock('../auth/webauthn', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../auth/webauthn')>();
  return {
    ...actual,
    verifyRegistration: async () => ({
      credentialId: `setup-key-${++keys.next}`,
      publicKey: 'c2V0dXAtcHVibGljLWtleQ',
      counter: 1,
      transports: ['internal'],
      aaguid: '00000000-0000-0000-0000-000000000000',
      flags: { credentialDeviceType: keys.bound ? 'singleDevice' : 'multiDevice', credentialBackedUp: !keys.bound },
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
  keys.bound = true;
  await resetLedger(owner);
  await owner.query('TRUNCATE public.sso_identity, public.console_session, public.passkey, public.invitation, public.recovery_code, public.person');
});

const context = () => makeSsoContext({ pool, prisma, anchors });

let n = 0;
const makePerson = (state = 'invited', role = 'technician') =>
  prisma.person.create({ data: { name: `Neu Person ${++n}`, role, state, created_at: new Date() } });

const makeWord = (personId: string, word: string, kind = 'invite') =>
  prisma.invitation.create({
    data: {
      kind, person_id: personId, word_hash: hashSecret(word),
      created_at: new Date(), expires_at: new Date(Date.now() + 15 * 60_000),
    },
  });

function request(path: string, body: unknown | null, cookie: string | null): Request {
  return new Request(`http://localhost:3100${path}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json', 'x-real-ip': '203.0.113.7',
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

// One setup whose answer verifies: the word starts the flow, the stub answer finishes it.
async function begin(ctx: Context, word: string): Promise<string> {
  return flowCookieOf(await beginSetup(request('/einrichtung/wort', { wort: word }, null), ctx));
}

const finish = (ctx: Context, cookie: string): Promise<Response> =>
  finishSetup(request('/einrichtung/verify', { id: 'setup-key', response: {} }, cookie), ctx);

const actor = (person: { id: string; name: string }): SignedIn =>
  ({ personId: person.id, role: 'admin', name: person.name, sessionId: 'session-1', verifiedAt: new Date() });

// A client that holds the lock of the person while it decides. The setup provably waits for the same lock.
async function holdPersonLock(personId: string): Promise<Client> {
  const holder = new Client({ connectionString: db.appUrl });
  await holder.connect();
  await holder.query('BEGIN');
  await holder.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`sso-link:${personId}`]);
  return holder;
}

async function waitForAdvisoryWaiter(): Promise<void> {
  for (let i = 0; i < 240; i += 1) {
    const { rows } = await owner.query<{ waiting: string }>(
      "SELECT count(*)::text AS waiting FROM pg_locks WHERE locktype = 'advisory' AND NOT granted",
    );
    if (Number(rows[0].waiting) > 0) return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error('the setup never waited for the person lock');
}

async function caught(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error('expected the setup to be refused');
}

it('waitsForTheLockOfThePersonToFinishTheSetup', async () => {
  const ctx = context();
  const who = await makePerson();
  await makeWord(who.id, 'wort-wartet');
  const cookie = await begin(ctx, 'wort-wartet');
  const holder = await holdPersonLock(who.id);
  try {
    const settingUp = finish(ctx, cookie);
    await waitForAdvisoryWaiter();
    await holder.query('COMMIT');
    const response = await settingUp;
    expect(response.status).toBe(200);
    expect(response.headers.get('set-cookie')).toContain(`${COOKIE}=`);
  } finally {
    await holder.end().catch(() => {});
  }
  expect(await prisma.passkey.count({ where: { person_id: who.id } })).toBe(1);
  expect((await prisma.person.findUniqueOrThrow({ where: { id: who.id } })).state).toBe('active');
  expect((await prisma.invitation.findFirstOrThrow({ where: { person_id: who.id } })).used_at).not.toBeNull();
  expect(await prisma.console_session.count({ where: { person_id: who.id, ended_at: null } })).toBe(1);
});

it('leavesNoSessionWhenThePersonIsLockedWhileTheSetupWaits', async () => {
  const ctx = context();
  const who = await makePerson();
  await makeWord(who.id, 'wort-gesperrt');
  const cookie = await begin(ctx, 'wort-gesperrt');
  const holder = await holdPersonLock(who.id);
  try {
    const settingUp = finish(ctx, cookie);
    await waitForAdvisoryWaiter();
    // The lock commits in exactly the window this lock has to close: after the setup read the person, before it
    // decides. Without the lock the setup would store a key and open a worthless session for a locked person.
    await prisma.person.update({ where: { id: who.id }, data: { state: 'disabled' } });
    await holder.query('COMMIT');
    const error = await caught(settingUp);
    expect(error).toBeInstanceOf(Refused);
    expect((error as Refused).message).toBe(WORD_UNUSABLE);
  } finally {
    await holder.end().catch(() => {});
  }
  expect(await prisma.passkey.count({ where: { person_id: who.id } })).toBe(0);
  expect(await prisma.console_session.count({ where: { person_id: who.id } })).toBe(0);
  expect((await prisma.invitation.findFirstOrThrow({ where: { person_id: who.id } })).used_at).toBeNull();
});

it('usesTheWordOnceWhenTwoSetupsMeetAtTheSameLock', async () => {
  const ctx = context();
  const who = await makePerson();
  await makeWord(who.id, 'wort-einmal');
  // Both flows began before either finished: each carries its own challenge, both the same word.
  const first = await begin(ctx, 'wort-einmal');
  const second = await begin(ctx, 'wort-einmal');
  const outcomes = await Promise.allSettled([finish(ctx, first), finish(ctx, second)]);
  const done = outcomes.filter((outcome) => outcome.status === 'fulfilled');
  expect(done).toHaveLength(1);
  const refused = outcomes.find((outcome) => outcome.status === 'rejected');
  expect(refused?.status === 'rejected' ? refused.reason : null).toBeInstanceOf(Refused);
  expect(refused?.status === 'rejected' ? (refused.reason as Refused).message : null).toBe(WORD_UNUSABLE);
  expect(await prisma.passkey.count({ where: { person_id: who.id } })).toBe(1);
  expect(await prisma.console_session.count({ where: { person_id: who.id } })).toBe(1);
});

it('runsTheSetupThroughOneChainConnection', async () => {
  const who = await makePerson();
  await makeWord(who.id, 'wort-schmal');
  // The person lock hangs on the transaction of the session insert, not on the chain pool: the ledger append of the
  // registration still gets its one connection. A lock held on a pool connection would wait here for a second one.
  const narrowPool = testPool(db.appUrl, 1);
  try {
    const narrow = makeSsoContext({ pool: narrowPool, prisma, anchors });
    const cookie = await begin(narrow, 'wort-schmal');
    const response = await finish(narrow, cookie);
    expect(response.status).toBe(200);
  } finally {
    await narrowPool.end();
  }
  expect(await prisma.console_session.count({ where: { person_id: who.id, ended_at: null } })).toBe(1);
});

it('takesTheSetupSessionWithALockThatComesRightAfterIt', async () => {
  const ctx = context();
  const admin = await makePerson('active', 'admin');
  const who = await makePerson();
  await makeWord(who.id, 'wort-danach');
  const cookie = await begin(ctx, 'wort-danach');
  expect((await finish(ctx, cookie)).status).toBe(200);
  await changeUserState(ctx, actor(admin), { personId: who.id, state: 'disabled' });
  // No ordering claim: the setup is finished before the lock starts. The test proves the sequel — the session the
  // setup opened is a session the lock sees and ends; the refusal when the lock wins is the window test.
  const sessions = await prisma.console_session.findMany({ where: { person_id: who.id } });
  expect(sessions).toHaveLength(1);
  expect(sessions[0].ended_at).not.toBeNull();
  const entry = (await queryAuditLedger(pool, { action: 'person_disable' })).entries[0];
  expect(entry.payload).toMatchObject({ sessions_ended: 1 });
  // The setup of an invited person names the key and the waking in the chain.
  expect((await queryAuditLedger(pool, { action: 'passkey_add' })).entries).toHaveLength(1);
  expect((await queryAuditLedger(pool, { action: 'person_enable' })).entries).toHaveLength(1);
});

it('decidesTheRuleOfTheRoleUnderTheLockWhenAPromotionWaits', async () => {
  const ctx = context();
  const admin = await makePerson('active', 'admin');
  const who = await makePerson('invited', 'technician');
  await makeWord(who.id, 'wort-befoerdert');
  // A syncing key (multiDevice, backed up): a technician may have it, an admin may not while the switch is on.
  // The answer verifies before the lock, under the old role.
  keys.bound = false;
  const cookie = await begin(ctx, 'wort-befoerdert');
  const holder = await holdPersonLock(who.id);
  try {
    const settingUp = finish(ctx, cookie);
    await waitForAdvisoryWaiter();
    // The promotion commits in exactly the window between "the answer verified" and "the key is stored".
    await changeUserRole(ctx, actor(admin), { personId: who.id, role: 'admin' });
    await holder.query('COMMIT');
    const error = await caught(settingUp);
    expect(error).toBeInstanceOf(Refused);
    expect((error as Refused).message).toBe(HARDWARE_KEY_NEEDED);
  } finally {
    await holder.end().catch(() => {});
  }
  expect(await prisma.passkey.count({ where: { person_id: who.id } })).toBe(0);
  expect(await prisma.console_session.count({ where: { person_id: who.id } })).toBe(0);
  expect((await prisma.invitation.findFirstOrThrow({ where: { person_id: who.id } })).used_at).toBeNull();
  expect((await prisma.person.findUniqueOrThrow({ where: { id: who.id } })).state).toBe('invited');
});
