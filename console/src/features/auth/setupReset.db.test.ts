import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { PrismaPg } from '@prisma/adapter-pg';
import { Client, type Pool } from 'pg';
import { PrismaClient } from '../../generated/prisma/client';
import { resetUserPasskeys } from '../admin/userState';
import { resetPasskey } from '../persons/admin';
import type { Carrier } from '../persons/entry';
import { resetLedger, rolledOut, type Anchors } from '../../../tests/db/helpers';
import { makeSsoContext } from '../../../tests/db/sso-harness';
import { startTestDb, testPool, type TestDb } from '../../../tests/db/testdb';
import type { Context } from './context';
import { Refused, WORD_UNUSABLE } from './route';
import type { SignedIn } from './sessions';
import { FLOW_COOKIE } from './sessions';
import { hashSecret } from './secrets';
import { beginSetup, finishSetup } from './setup';

// A passkey reset withdraws every open setup word with the keys — in the console and on the command line. A setup
// flow that already began must not register a new key for a person whose passkeys were just withdrawn. The WebAuthn
// answer is a stub, as in setupLock.db.test.ts: the rule under test is the word and the lock, not the cryptography.
let nextKey = 0;
vi.mock('../auth/webauthn', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../auth/webauthn')>();
  return {
    ...actual,
    verifyRegistration: async () => ({
      credentialId: `reset-key-${++nextKey}`,
      publicKey: 'cmVzZXQtcHVibGljLWtleQ',
      counter: 1,
      transports: ['internal'],
      aaguid: '00000000-0000-0000-0000-000000000000',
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
  await owner.query('TRUNCATE public.sso_identity, public.console_session, public.passkey, public.invitation, public.recovery_code, public.person');
});

const context = () => makeSsoContext({ pool, prisma, anchors });

let n = 0;
const makePerson = (state = 'active', role = 'technician') =>
  prisma.person.create({ data: { name: `Reset Person ${++n}`, role, state, created_at: new Date() } });

const makeWord = (personId: string, word: string) =>
  prisma.invitation.create({
    data: {
      kind: 'invite', person_id: personId, word_hash: hashSecret(word),
      created_at: new Date(), expires_at: new Date(Date.now() + 15 * 60_000),
    },
  });

const actor = (person: { id: string; name: string }): SignedIn =>
  ({ personId: person.id, role: 'admin', name: person.name, sessionId: 'session-1', verifiedAt: new Date() });

const commandCarrier = (person: { id: string; name: string }): Carrier =>
  ({ byId: person.id, by: person.name, byRole: 'admin', osUser: null, verifiedAt: new Date() });

function request(body: unknown, cookie: string | null): Request {
  return new Request('http://localhost:3100/einrichtung/verify', {
    method: 'POST',
    headers: {
      'content-type': 'application/json', 'x-real-ip': '203.0.113.7',
      ...(cookie === null ? {} : { cookie }),
    },
    body: JSON.stringify(body),
  });
}

function flowCookieOf(response: Response): string {
  const match = (response.headers.get('set-cookie') ?? '').match(new RegExp(`${FLOW_COOKIE}=([0-9a-f]{32})`));
  expect(match, 'the answer carries the cookie of the flow').not.toBeNull();
  return `${FLOW_COOKIE}=${match![1]}`;
}

// The flow of a setup whose word is valid at the start; the answer is only given after the reset.
async function begin(ctx: Context, word: string): Promise<string> {
  const started = await beginSetup(
    new Request('http://localhost:3100/einrichtung/wort', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-real-ip': '203.0.113.7' },
      body: JSON.stringify({ wort: word }),
    }),
    ctx,
  );
  return flowCookieOf(started);
}

const finish = (ctx: Context, cookie: string): Promise<Response> =>
  finishSetup(request({ id: 'setup-key', response: {} }, cookie), ctx);

async function caught(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error('expected the setup to be refused');
}

// A client that holds the lock of the person while it decides. The command line reset provably waits for it.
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
  throw new Error('the reset never waited for the person lock');
}

// What a withdrawn word leaves behind: a refusal with the word text, no key, no session, and exactly the word the
// reset handed out open.
async function expectWithdrawn(ctx: Context, cookie: string, personId: string): Promise<void> {
  const error = await caught(finish(ctx, cookie));
  expect(error).toBeInstanceOf(Refused);
  expect((error as Refused).message).toBe(WORD_UNUSABLE);
  expect(await prisma.passkey.count({ where: { person_id: personId } })).toBe(0);
  expect(await prisma.console_session.count({ where: { person_id: personId } })).toBe(0);
  expect(await prisma.invitation.count({ where: { person_id: personId, used_at: null } })).toBe(1);
  expect(await prisma.invitation.count({ where: { person_id: personId, used_at: { not: null } } })).toBe(1);
}

it('turnsAwayASetupWhoseWordTheConsoleResetWithdrew', async () => {
  const ctx = context();
  const admin = await makePerson('active', 'admin');
  const who = await makePerson();
  await makeWord(who.id, 'wort-konsole');
  const cookie = await begin(ctx, 'wort-konsole');
  // The reset commits while the setup flow is open: the word it read is withdrawn with the keys.
  await resetUserPasskeys(ctx, actor(admin), { personId: who.id });
  await expectWithdrawn(ctx, cookie, who.id);
});

it('turnsAwayASetupWhoseWordTheCommandLineResetWithdrew', async () => {
  const ctx = context();
  const admin = await makePerson('active', 'admin');
  const who = await makePerson();
  await makeWord(who.id, 'wort-cli');
  const cookie = await begin(ctx, 'wort-cli');
  await resetPasskey({ pool, prisma }, { personId: who.id }, commandCarrier(admin), anchors);
  await expectWithdrawn(ctx, cookie, who.id);
});

it('waitsForTheLockOfThePersonToResetPasskeys', async () => {
  const admin = await makePerson('active', 'admin');
  const who = await makePerson();
  const holder = await holdPersonLock(who.id);
  try {
    // The command line took no lock before Wave 5: this wait is the proof that it takes the same one as the console.
    const resetting = resetPasskey({ pool, prisma }, { personId: who.id }, commandCarrier(admin), anchors);
    await waitForAdvisoryWaiter();
    await holder.query('COMMIT');
    expect((await resetting).person.id).toBe(who.id);
  } finally {
    await holder.end().catch(() => {});
  }
  expect(await prisma.invitation.count({ where: { person_id: who.id, used_at: null } })).toBe(1);
});
