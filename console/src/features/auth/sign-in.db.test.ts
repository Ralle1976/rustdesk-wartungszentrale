import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { PrismaPg } from '@prisma/adapter-pg';
import { Client, Pool } from 'pg';
import { PrismaClient } from '../../generated/prisma/client';
import { startTestDb, type TestDb } from '../../../tests/db/testdb';
import { rolledOut, type Anchors } from '../../../tests/db/helpers';
import { RateLimited } from '../devices/limit';
import { Challenges } from './challenges';
import type { Context } from './context';
import { LoginLimits } from './limits';
import { beginRecovery } from './recover';
import { CODE_UNUSABLE, FLOW_EXPIRED, Refused, SIGN_IN_FAILED } from './route';
import { hashSecret } from './secrets';
import type { SignedIn } from './sessions';
import { FLOW_COOKIE } from './sessions';
import { beginConfirmation, beginSignIn, finishConfirmation, finishSignIn } from './sign-in';

// The boundaries of the sign-in and of the recovery against the database. The WebAuthn answer of
// a real authenticator belongs to the end-to-end tests; here every answer is junk, and the rules
// around it have to hold all the same: who is refused, with what answer, and how often.

let db!: TestDb;
let owner!: Client;
let pool!: Pool;
let prisma!: PrismaClient;
let anchors!: Anchors;

const CONSOLE = {
  origin: 'http://localhost:3100',
  rpId: 'localhost',
  rpName: 'Wartungszentrale',
  requireHardwareKey: true,
  allowWebRecovery: true,
};
// A documentation address of TEST-NET-3: the limit counts it like any address, and no real host
// appears in a test.
const ADDRESS = '203.0.113.7';

beforeAll(async () => {
  db = await startTestDb();
  owner = new Client({ connectionString: db.ownerUrl });
  pool = new Pool({ connectionString: db.appUrl });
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
  // Clearing is the owner's job: the application role never deletes (design, section 7).
  await owner.query('TRUNCATE public.sso_identity, public.console_session, public.passkey, public.invitation, public.recovery_code, public.person');
});

// A context of the test: fresh challenges and a fresh budget per test, the limits as in operation.
function contextWith(limits: LoginLimits = new LoginLimits()): Context {
  return { pool, prisma, anchors, console: CONSOLE, challenges: new Challenges(), limits };
}

function request(path: string, body: unknown | null, cookie: string | null): Request {
  return new Request(`http://localhost:3100${path}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json', 'x-real-ip': ADDRESS,
      ...(cookie === null ? {} : { cookie }),
    },
    body: body === null ? undefined : JSON.stringify(body),
  });
}

const flowCookieOf = (flowId: string): string => `${FLOW_COOKIE}=${flowId}`;

function flowIdOf(response: Response): string {
  const header = response.headers.get('set-cookie') ?? '';
  const match = header.match(new RegExp(`${FLOW_COOKIE}=([0-9a-f]{32})`));
  expect(match, 'the answer carries the cookie of the flow').not.toBeNull();
  return match![1];
}

let n = 0;
const makePerson = (state = 'active', role = 'technician') =>
  prisma.person.create({ data: { name: `Person ${++n}`, role, state, created_at: new Date() } });

const makePasskey = (personId: string, overrides: object = {}) =>
  prisma.passkey.create({
    data: {
      person_id: personId, credential_id: randomBytes(16).toString('base64url'), public_key: 'Y29zZS1rZXk',
      counter: BigInt(7), device_type: 'singleDevice', backed_up: false, created_at: new Date(), ...overrides,
    },
  });

async function caught(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error('expected the call to be refused');
}

async function refused(promise: Promise<unknown>): Promise<Refused> {
  const error = await caught(promise);
  expect(error).toBeInstanceOf(Refused);
  return error as Refused;
}

it('signIn_givesOptionsAndAChallengeThatIsUsedOnce', async () => {
  const ctx = contextWith();
  const response = await beginSignIn(request('/anmeldung/options', null, null), ctx);
  expect(response.status).toBe(200);
  const options = await response.json();
  expect(options.challenge).toMatch(/^[A-Za-z0-9_-]+$/);
  // userVerification is required, never preferred: the assertion is the second factor.
  expect(options.userVerification).toBe('required');
  const flow = ctx.challenges.take(flowIdOf(response));
  expect(flow).toMatchObject({ kind: 'login', personId: null, invitationId: null, recoveryCodeId: null });
  // The store gives a challenge up once: a second take finds nothing.
  expect(ctx.challenges.take(flowIdOf(response))).toBeNull();
});

it('signIn_refusesAMissingFlowAndAFlowOfAnotherKind', async () => {
  const ctx = contextWith();
  const body = { id: 'irgendein-schluessel', response: {} };
  // No cookie at all: the flow is expired before it began.
  let error = await refused(finishSignIn(request('/anmeldung/verify', body, null), ctx));
  expect([error.status, error.message]).toEqual([400, FLOW_EXPIRED]);
  // A cookie that is not an id of the store, and a flow of another kind on the sign-in route.
  error = await refused(finishSignIn(request('/anmeldung/verify', body, flowCookieOf('0'.repeat(32))), ctx));
  expect(error.message).toBe(FLOW_EXPIRED);
  const confirm = ctx.challenges.put({ kind: 'confirm', personId: null, invitationId: null, recoveryCodeId: null }, 'c');
  error = await refused(finishSignIn(request('/anmeldung/verify', body, flowCookieOf(confirm.id)), ctx));
  expect(error.message).toBe(FLOW_EXPIRED);
});

it('signIn_answersAnUnknownKeyLikeAWrongSignature', async () => {
  const ctx = contextWith();
  const who = await makePerson();
  const key = await makePasskey(who.id);
  // An answer for a key nobody holds, and an answer of junk for a key that is held: the same
  // answer for both, so that nobody learns which keys exist.
  for (const credential of ['unbekannter-schluessel', key.credential_id]) {
    const begun = await beginSignIn(request('/anmeldung/options', null, null), ctx);
    const error = await refused(finishSignIn(
      request('/anmeldung/verify', { id: credential, response: { junk: true } }, flowCookieOf(flowIdOf(begun))), ctx,
    ));
    expect([error.status, error.message]).toEqual([401, SIGN_IN_FAILED]);
  }
  // Nothing moved: the counter stays, and no session was opened.
  expect((await prisma.passkey.findUniqueOrThrow({ where: { id: key.id } })).counter).toBe(7n);
  expect(await prisma.console_session.count()).toBe(0);
});

it('signIn_refusesARevokedKeyAndASwitchedOffPerson', async () => {
  const ctx = contextWith();
  const who = await makePerson();
  const revoked = await makePasskey(who.id, { revoked_at: new Date() });
  const off = await makePerson('disabled');
  const offKey = await makePasskey(off.id);
  for (const credential of [revoked.credential_id, offKey.credential_id]) {
    const begun = await beginSignIn(request('/anmeldung/options', null, null), ctx);
    const error = await refused(finishSignIn(
      request('/anmeldung/verify', { id: credential, response: {} }, flowCookieOf(flowIdOf(begun))), ctx,
    ));
    // The same answer as for a wrong signature: the state of a person or of a key is nobody's business.
    expect([error.status, error.message]).toEqual([401, SIGN_IN_FAILED]);
  }
  expect(await prisma.console_session.count()).toBe(0);
});

it('signIn_givesAFlowUpOnce', async () => {
  const ctx = contextWith();
  const who = await makePerson();
  const key = await makePasskey(who.id);
  const begun = await beginSignIn(request('/anmeldung/options', null, null), ctx);
  const cookie = flowCookieOf(flowIdOf(begun));
  const body = { id: key.credential_id, response: {} };
  // The first answer is refused for the junk, but it took the challenge out of the store.
  const first = await refused(finishSignIn(request('/anmeldung/verify', body, cookie), ctx));
  expect(first.message).toBe(SIGN_IN_FAILED);
  // A recorded second request with the same cookie finds no flow: a replay is refused earlier.
  const second = await refused(finishSignIn(request('/anmeldung/verify', body, cookie), ctx));
  expect([second.status, second.message]).toEqual([400, FLOW_EXPIRED]);
});

it('signIn_countsTheAddressAndRefusesWhenTheBudgetIsGone', async () => {
  const ctx = contextWith(new LoginLimits({ login: { points: 3, duration: 60 } }));
  for (let i = 0; i < 3; i++) {
    expect((await beginSignIn(request('/anmeldung/options', null, null), ctx)).status).toBe(200);
  }
  // The fourth try of the same address within the minute: refused before any database is read.
  expect(await caught(beginSignIn(request('/anmeldung/options', null, null), ctx))).toBeInstanceOf(RateLimited);
  // Another address still has its own budget.
  const other = new Request('http://localhost:3100/anmeldung/options', { method: 'POST', headers: { 'x-real-ip': '203.0.113.8' } });
  expect((await beginSignIn(other, ctx)).status).toBe(200);
});

it('confirmation_refusesWithoutAKeyAndWithAFlowOfAnotherPerson', async () => {
  const ctx = contextWith();
  const me = await makePerson('active', 'owner');
  const meSignedIn: SignedIn = { personId: me.id, name: me.name, role: 'owner', sessionId: 'sitzung-1', verifiedAt: new Date() };
  // Without a key there is nothing to confirm with.
  let error = await refused(beginConfirmation(ctx, meSignedIn));
  expect([error.status, error.message]).toEqual([403, SIGN_IN_FAILED]);
  // A revoked key is no key.
  await makePasskey(me.id, { revoked_at: new Date() });
  error = await refused(beginConfirmation(ctx, meSignedIn));
  expect(error.status).toBe(403);

  // With a live key the confirmation offers exactly the keys of the person.
  const key = await makePasskey(me.id);
  const begun = await beginConfirmation(ctx, meSignedIn);
  expect(begun.status).toBe(200);
  // The revoked key is not offered; the library adds its own fields next to the id.
  const allow = (await begun.json()).allowCredentials;
  expect(allow).toHaveLength(1);
  expect(allow[0].id).toBe(key.credential_id);

  // A flow of another person confirms nothing for this one, not even with that person's key.
  const other = await makePerson('active', 'admin');
  const otherKey = await makePasskey(other.id);
  const foreign = ctx.challenges.put({ kind: 'confirm', personId: other.id, invitationId: null, recoveryCodeId: null }, 'c');
  const meOther: SignedIn = { ...meSignedIn, personId: me.id };
  error = await refused(finishConfirmation(
    request('/anmeldung/verify', { id: otherKey.credential_id, response: {} }, flowCookieOf(foreign.id)), ctx, meOther,
  ));
  expect([error.status, error.message]).toEqual([401, SIGN_IN_FAILED]);
  // A confirmation that was refused moved no counter and confirmed no session.
  expect((await prisma.passkey.findUniqueOrThrow({ where: { id: otherKey.id } })).counter).toBe(7n);
});

it('recovery_answersEveryUnusableCodeTheSame', async () => {
  const ctx = contextWith();
  // The database allows exactly one owner row (person_owner_once): the switched-off owner is the
  // same person, switched off after her codes were made.
  const owner = await makePerson('active', 'owner');
  const admin = await makePerson('active', 'admin');
  const code = (personId: string, overrides: object = {}) => {
    const text = randomBytes(16).toString('hex');
    return prisma.recovery_code.create({ data: { person_id: personId, code_hash: hashSecret(text), created_at: new Date(), ...overrides } })
      .then((row) => ({ row, text }));
  };
  const good = await code(owner.id);
  const used = await code(owner.id, { used_at: new Date() });
  const notOwners = await code(admin.id);
  const whileOff = await code(owner.id);

  // Unknown, used, not the owner's: one answer for all three, so that a try learns nothing about
  // the codes that exist.
  for (const text of ['unbekannter-code', used.text, notOwners.text]) {
    const error = await refused(beginRecovery(request('/wiederherstellung/options', { code: text }, null), ctx));
    expect([error.status, error.message]).toEqual([400, CODE_UNUSABLE]);
  }
  // The owner switched off: her own code answers the same.
  await prisma.person.update({ where: { id: owner.id }, data: { state: 'disabled' } });
  const off = await refused(beginRecovery(request('/wiederherstellung/options', { code: whileOff.text }, null), ctx));
  expect([off.status, off.message]).toEqual([400, CODE_UNUSABLE]);
  await prisma.person.update({ where: { id: owner.id }, data: { state: 'active' } });
  // The code of the owner opens the registration of a new key.
  const begun = await beginRecovery(request('/wiederherstellung/options', { code: good.text }, null), ctx);
  expect(begun.status).toBe(200);
  const flow = ctx.challenges.take(flowIdOf(begun));
  expect(flow).toMatchObject({ kind: 'recovery', personId: owner.id, recoveryCodeId: good.row.id });
  // The code is not used up by beginning: only the finished recovery uses it.
  expect((await prisma.recovery_code.findUniqueOrThrow({ where: { id: good.row.id } })).used_at).toBeNull();
});

it('recovery_countsTheAddressAndTheWholeProcess', async () => {
  const ctx = contextWith(new LoginLimits({ recovery: { points: 2, duration: 60 }, recoveryAll: { points: 3, duration: 60 } }));
  const body = { code: 'egal' };
  for (let i = 0; i < 2; i++) {
    expect(await refused(beginRecovery(request('/wiederherstellung/options', body, null), ctx))).toBeInstanceOf(Refused);
  }
  // The budget of the address is gone: the limit refuses before the database is asked.
  expect(await caught(beginRecovery(request('/wiederherstellung/options', body, null), ctx))).toBeInstanceOf(RateLimited);
  // Another address reaches the budget of the whole process, which has one try left.
  const other = () => new Request('http://localhost:3100/wiederherstellung/options', {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-real-ip': '203.0.113.9' }, body: JSON.stringify(body),
  });
  expect(await caught(beginRecovery(other(), ctx))).toBeInstanceOf(Refused);
  expect(await caught(beginRecovery(other(), ctx))).toBeInstanceOf(RateLimited);
});

it('recovery_refusesImmediatelyWhenWebRecoveryIsDisabledWithoutTouchingRateLimit', async () => {
  const limits = new LoginLimits({ recovery: { points: 1, duration: 60 }, recoveryAll: { points: 1, duration: 60 } });
  const closedCtx: Context = { ...contextWith(limits), console: { ...CONSOLE, allowWebRecovery: false } };
  for (let i = 0; i < 3; i++) {
    const err = await refused(beginRecovery(request('/wiederherstellung/options', { code: 'egal' }, null), closedCtx));
    expect(err.status).toBe(404);
  }
});
