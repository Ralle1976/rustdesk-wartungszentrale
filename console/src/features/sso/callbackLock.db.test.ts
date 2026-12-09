import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { PrismaPg } from '@prisma/adapter-pg';
import { Client, type Pool } from 'pg';
import { PrismaClient } from '../../generated/prisma/client';
import { rolledOut, resetLedger, type Anchors } from '../../../tests/db/helpers';
import { makeSsoContext, signInThroughIdp, SSO_ISSUER } from '../../../tests/db/sso-harness';
import { startTestDb, testPool, type TestDb } from '../../../tests/db/testdb';
import type { SignedIn } from '../auth/sessions';
import { queryAuditLedger } from '../audit/service';
import { revokeSsoLink, restoreSsoLink } from '../admin/ssoActions';
import { clearDiscoveryCache } from './oidc';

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
  clearDiscoveryCache();
  await resetLedger(owner);
  await owner.query('TRUNCATE public.sso_identity, public.console_session, public.passkey, public.invitation, public.recovery_code, public.person, public.device');
});

const context = () => makeSsoContext({ pool, prisma, anchors });

async function makePerson(name: string, role: 'admin' | 'technician', withKey = true) {
  const person = await prisma.person.create({ data: { name, role, state: 'active', created_at: new Date() } });
  if (withKey) {
    await prisma.passkey.create({
      data: {
        person_id: person.id,
        credential_id: `key-${name}`,
        public_key: 'cHJ1ZWZ1bmc',
        device_type: 'singleDevice',
        backed_up: false,
        created_at: new Date(),
      },
    });
  }
  return person;
}

async function makeLink(personId: string, subject: string) {
  return prisma.sso_identity.create({
    data: {
      person_id: personId,
      provider: 'Microsoft Entra ID',
      issuer: SSO_ISSUER,
      external_subject: subject,
      email: 'clara@corp.test',
      mapped_groups: '["Wartung-Admins"]',
      created_at: new Date(),
    },
  });
}

const actor = (person: { id: string; name: string }, role = 'admin'): SignedIn => ({
  personId: person.id,
  role,
  name: person.name,
  sessionId: 'session-1',
  verifiedAt: new Date(),
});

// A withdrawal holds the lock of the person while it decides and writes. This client stands in for it, so that a
// callback that starts in between is provably waiting for the same lock.
async function holdPersonLock(personId: string): Promise<Client> {
  const holder = new Client({ connectionString: db.appUrl });
  await holder.connect();
  await holder.query('BEGIN');
  await holder.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`sso-link:${personId}`]);
  return holder;
}

// Waits until some session of the cluster asks for an advisory lock that it does not hold. The only such session in
// these tests is the callback, so this proves the callback reached the person lock.
async function waitForAdvisoryWaiter(): Promise<void> {
  for (let i = 0; i < 240; i += 1) {
    const { rows } = await owner.query<{ waiting: string }>(
      "SELECT count(*)::text AS waiting FROM pg_locks WHERE locktype = 'advisory' AND NOT granted",
    );
    if (Number(rows[0].waiting) > 0) return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error('the callback never waited for the person lock');
}

it('turnsAwayALinkThatWasWithdrawnWhileTheCallbackWaited', async () => {
  const ctx = context();
  const target = await makePerson('Ziel Person', 'technician');
  const link = await makeLink(target.id, 'sub-wartend');

  const holder = await holdPersonLock(target.id);
  try {
    const callback = signInThroughIdp(ctx, 'sub-wartend');
    await waitForAdvisoryWaiter();

    // The withdrawal commits in exactly the window the lock has to close: after the callback read the link, before
    // it decides. It writes the column directly; the console's own action is covered by the links suite.
    await prisma.sso_identity.update({ where: { id: link.id }, data: { revoked_at: new Date() } });
    await holder.query('COMMIT');

    const response = await callback;
    expect(response.status).toBe(302);
    expect(response.headers.get('location')).toContain('sso_error=account_disabled');
    expect(await prisma.console_session.count({ where: { person_id: target.id } })).toBe(0);

    const denied = (await queryAuditLedger(pool, { action: 'sso_login_denied' })).entries[0];
    expect(denied.payload).toMatchObject({ reason: 'sso_revoked' });
  } finally {
    await holder.end().catch(() => {});
  }
});

it('leavesNoOpenSessionWhenLoginAndWithdrawalRace', async () => {
  const ctx = context();
  const admin = await makePerson('Admin Person', 'admin');
  const target = await makePerson('Ziel Person', 'technician');
  const link = await makeLink(target.id, 'sub-rennen');

  const holder = await holdPersonLock(target.id);
  try {
    const callback = signInThroughIdp(ctx, 'sub-rennen');
    await waitForAdvisoryWaiter();
    // The withdrawal is issued while both wait: whichever takes the lock first, the account must not keep an open
    // session that was opened with a link the other one just withdrew.
    const withdrawal = revokeSsoLink(ctx, actor(admin), { personId: target.id, linkId: link.id });
    await holder.query('COMMIT');

    const [login, revoked] = await Promise.allSettled([callback, withdrawal]);
    expect(login.status).toBe('fulfilled');
    expect(revoked.status).toBe('fulfilled');

    // The login either came first (then the withdrawal ended exactly the session it opened) or the withdrawal came
    // first (then the login was turned away). No third outcome.
    const sessions = await prisma.console_session.findMany({ where: { person_id: target.id } });
    const logins = (await queryAuditLedger(pool, { action: 'sso_login' })).entries;
    if (sessions.length > 0) {
      expect(logins).toHaveLength(1);
      expect(revoked.status === 'fulfilled' ? revoked.value.sessionsEnded : null).toBe(1);
    } else {
      expect(logins).toHaveLength(0);
    }
    for (const session of sessions) expect(session.ended_at).not.toBeNull();
  } finally {
    await holder.end().catch(() => {});
  }

  expect((await prisma.sso_identity.findUniqueOrThrow({ where: { id: link.id } })).revoked_at).not.toBeNull();
});

it('keepsALockedPersonLockedAndTurnsTheLoginAway', async () => {
  const ctx = context();
  const target = await prisma.person.create({
    data: { name: 'Gesperrt Person', role: 'technician', state: 'disabled', created_at: new Date() },
  });
  await makeLink(target.id, 'sub-gesperrt');

  const response = await signInThroughIdp(ctx, 'sub-gesperrt');
  expect(response.status).toBe(302);
  expect(response.headers.get('location')).toContain('sso_error=account_disabled');
  expect(await prisma.console_session.count({ where: { person_id: target.id } })).toBe(0);

  const denied = (await queryAuditLedger(pool, { action: 'sso_login_denied' })).entries[0];
  expect(denied.payload).toMatchObject({ reason: 'person_disabled' });
  expect((await prisma.person.findUniqueOrThrow({ where: { id: target.id } })).state).toBe('disabled');
});

it('liftsAWithdrawalOnceEvenWhenTwoAdminsAskAtTheSameTime', async () => {
  const ctx = context();
  const admin = await makePerson('Admin Person', 'admin');
  const target = await makePerson('Ziel Person', 'technician');
  const link = await makeLink(target.id, 'sub-zurueck');
  await prisma.sso_identity.update({ where: { id: link.id }, data: { revoked_at: new Date() } });

  const results = await Promise.allSettled([
    restoreSsoLink(ctx, actor(admin), { personId: target.id, linkId: link.id }),
    restoreSsoLink(ctx, actor(admin), { personId: target.id, linkId: link.id }),
  ]);
  expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
  expect(results.filter((result) => result.status === 'rejected')).toHaveLength(1);
  expect((await queryAuditLedger(pool, { action: 'sso_link_restore' })).entries).toHaveLength(1);
  expect((await prisma.sso_identity.findUniqueOrThrow({ where: { id: link.id } })).revoked_at).toBeNull();
});

it('withdrawsAndRestoresWithOneChainConnection', async () => {
  const admin = await makePerson('Admin Person', 'admin');
  const target = await makePerson('Ziel Person', 'technician');
  const link = await makeLink(target.id, 'sub-schmal');

  // One connection for the chain: the person lock hangs on the transaction, not on this pool, so the ledger append
  // still gets its connection. A lock held on a pool connection would wait here for a second one and time out.
  const narrowPool = testPool(db.appUrl, 1);
  try {
    const narrow = makeSsoContext({ pool: narrowPool, prisma, anchors });
    const withdrawn = await revokeSsoLink(narrow, actor(admin), { personId: target.id, linkId: link.id });
    expect(withdrawn.sessionsEnded).toBe(0);
    await restoreSsoLink(narrow, actor(admin), { personId: target.id, linkId: link.id });
  } finally {
    await narrowPool.end();
  }
  expect((await prisma.sso_identity.findUniqueOrThrow({ where: { id: link.id } })).revoked_at).toBeNull();
});
