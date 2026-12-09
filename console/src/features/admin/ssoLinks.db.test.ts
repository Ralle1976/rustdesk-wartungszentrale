import { createHash } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { PrismaPg } from '@prisma/adapter-pg';
import { Client, type Pool } from 'pg';
import { PrismaClient } from '../../generated/prisma/client';
import { rolledOut, resetLedger, type Anchors } from '../../../tests/db/helpers';
import { makeMockIdp, makeSsoContext, ssoConfig, SSO_CONSOLE, SSO_ISSUER } from '../../../tests/db/sso-harness';
import { startTestDb, testPool, type TestDb } from '../../../tests/db/testdb';
import { Refused } from '../auth/route';
import { SSO_FLOW_COOKIE, type SignedIn } from '../auth/sessions';
import { checkAuditIntegrity, queryAuditLedger } from '../audit/service';
import { clearDiscoveryCache } from '../sso/oidc';
import { beginSsoLogin, finishSsoCallback } from '../sso/service';
import { SsoStateStore } from '../sso/store';
import { restoreSsoLink, revokeSsoLink } from './ssoActions';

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

async function makePerson(name: string, role: 'owner' | 'admin' | 'technician' = 'technician', withKey = false) {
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

async function makeLink(personId: string, subject: string, provider = 'Microsoft Entra ID') {
  return prisma.sso_identity.create({
    data: {
      person_id: personId,
      provider,
      issuer: SSO_ISSUER,
      external_subject: subject,
      email: 'clara@corp.test',
      mapped_groups: '["Wartung-Admins"]',
      created_at: new Date(),
    },
  });
}

async function giveWord(personId: string) {
  return prisma.invitation.create({
    data: {
      kind: 'invite',
      person_id: personId,
      word_hash: createHash('sha256').update(personId).digest('hex'),
      created_at: new Date(),
      expires_at: new Date(Date.now() + 15 * 60_000),
    },
  });
}

const actor = (person: { id: string; name: string }, role = 'admin'): SignedIn => ({
  personId: person.id,
  name: person.name,
  role,
  sessionId: 'session-1',
  verifiedAt: new Date(),
});

// One domain login end to end, with the mock provider of the harness: the answer of the callback and nothing else.
async function signInThroughIdp(subject: string) {
  const ctx = context();
  const store = new SsoStateStore();
  const idp = makeMockIdp(['Wartung-Admins'], subject, 'Ziel Person');
  const config = ssoConfig(true);
  const start = await beginSsoLogin(
    new Request(`${SSO_CONSOLE.origin}/api/auth/sso/login`, { headers: { 'x-real-ip': '203.0.113.10' } }),
    ctx,
    { config, store, fetcher: idp.fetcher },
  );
  const location = new URL(start.headers.get('location')!);
  idp.setNonce(location.searchParams.get('nonce')!);
  const flow = /__Host-wartung-sso=([0-9a-f]{32})/.exec(start.headers.get('set-cookie') ?? '')?.[1] ?? '';
  return finishSsoCallback(
    new Request(
      `${SSO_CONSOLE.origin}/api/auth/sso/callback?code=code-1&state=${encodeURIComponent(location.searchParams.get('state')!)}`,
      { headers: { cookie: `${SSO_FLOW_COOKIE}=${flow}`, 'x-real-ip': '203.0.113.10' } },
    ),
    ctx,
    { config, store, fetcher: idp.fetcher },
  );
}

it('withdrawingALinkEndsSessionsAndRefusesTheLoginUntilItIsRestored', async () => {
  const ctx = context();
  const ownerPerson = await makePerson('Chefin', 'owner', true);
  const target = await makePerson('Ziel Person', 'technician', true);
  const link = await makeLink(target.id, 'sub-ziel');
  const session = await prisma.console_session.create({
    data: {
      person_id: target.id,
      token_hash: 'a'.repeat(64),
      created_at: new Date(),
      last_seen_at: new Date(),
    },
  });

  const now = new Date('2026-12-09T10:00:00.000Z');
  const ownerActor = actor(ownerPerson, 'owner');
  const changed = await revokeSsoLink(ctx, ownerActor, { personId: target.id, linkId: link.id }, now);

  expect(changed).toMatchObject({ personId: target.id, linkId: link.id, sessionsEnded: 1 });
  expect((await prisma.sso_identity.findUniqueOrThrow({ where: { id: link.id } })).revoked_at).toEqual(now);
  expect((await prisma.console_session.findUniqueOrThrow({ where: { id: session.id } })).ended_at).toEqual(now);

  // The chain holds the withdrawal, and it holds no mail address and no external subject of the person.
  const entry = (await queryAuditLedger(pool, { action: 'sso_link_revoke' })).entries[0];
  expect(entry).toMatchObject({ actionType: 'sso_link_revoke', actor: 'Chefin', actorRole: 'owner' });
  expect(entry.payload).toMatchObject({
    person: { id: target.id, name: 'Ziel Person', role: 'technician' },
    link: { id: link.id, provider: 'Microsoft Entra ID', issuer: SSO_ISSUER },
    sessions_ended: 1,
    by: 'Chefin',
  });
  expect(JSON.stringify(entry.payload)).not.toContain('clara@corp.test');
  expect(JSON.stringify(entry.payload)).not.toContain('sub-ziel');

  // The domain login is refused with the reason the callback has always known and nothing new opens.
  const refused = await signInThroughIdp('sub-ziel');
  expect(refused.status).toBe(302);
  expect(refused.headers.get('location')).toContain('sso_error=account_disabled');
  const denied = (await queryAuditLedger(pool, { action: 'sso_login_denied' })).entries[0];
  expect(denied.payload).toMatchObject({ reason: 'sso_revoked' });
  expect(await prisma.console_session.count({ where: { person_id: target.id, ended_at: null } })).toBe(0);

  // Giving the link back opens the way again, and the login names the person it belongs to.
  await restoreSsoLink(ctx, ownerActor, { personId: target.id, linkId: link.id });
  expect((await prisma.sso_identity.findUniqueOrThrow({ where: { id: link.id } })).revoked_at).toBeNull();

  const allowed = await signInThroughIdp('sub-ziel');
  expect(allowed.status).toBe(200);
  expect((await queryAuditLedger(pool, { action: 'sso_login' })).entries).toHaveLength(1);
  expect(await prisma.console_session.count({ where: { person_id: target.id, ended_at: null } })).toBe(1);

  expect((await checkAuditIntegrity(ctx)).chain.ok).toBe(true);
});

it('refusesTheOwnerTheCallerTheLastWayInAndForeignLinks', async () => {
  const ctx = context();
  const admin = await makePerson('Admin Person', 'admin', true);
  const ownerPerson = await makePerson('Eigentümerin', 'owner', true);
  const ownerLink = await makeLink(ownerPerson.id, 'sub-owner');

  await expect(revokeSsoLink(ctx, actor(admin), { personId: ownerPerson.id, linkId: ownerLink.id })).rejects.toMatchObject({
    status: 403,
  });

  // The caller's own link: a second admin cuts it, nobody cuts their own.
  const selfLink = await makeLink(admin.id, 'sub-admin');
  await expect(revokeSsoLink(ctx, actor(admin), { personId: admin.id, linkId: selfLink.id })).rejects.toMatchObject({
    status: 403,
  });

  // The last way in: no key, no other live link, no open word.
  const solo = await makePerson('Ohne Zugang', 'technician');
  const soloLink = await makeLink(solo.id, 'sub-solo');
  await expect(revokeSsoLink(ctx, actor(admin), { personId: solo.id, linkId: soloLink.id })).rejects.toThrow(
    /keinen Weg mehr hinein/,
  );

  // An open setup word is a way back, so the withdrawal may run; the account stays as it is.
  await giveWord(solo.id);
  const withdrawn = await revokeSsoLink(ctx, actor(admin), { personId: solo.id, linkId: soloLink.id });
  expect(withdrawn.sessionsEnded).toBe(0);

  // A link of another person is treated like an unknown one.
  const outsider = await makePerson('Fremde Person', 'technician', true);
  const outsiderLink = await makeLink(outsider.id, 'sub-outsider');
  await expect(revokeSsoLink(ctx, actor(admin), { personId: solo.id, linkId: outsiderLink.id })).rejects.toMatchObject({
    status: 404,
  });

  // Twice is once too often, in both directions.
  await expect(revokeSsoLink(ctx, actor(admin), { personId: solo.id, linkId: soloLink.id })).rejects.toThrow(
    /bereits entzogen/,
  );
  await expect(restoreSsoLink(ctx, actor(admin), { personId: outsider.id, linkId: outsiderLink.id })).rejects.toThrow(
    /nicht entzogen/,
  );

  // Malformed identifiers are refused before the database is asked.
  await expect(revokeSsoLink(ctx, actor(admin), { personId: 'nope', linkId: soloLink.id })).rejects.toBeInstanceOf(Refused);
  await expect(revokeSsoLink(ctx, actor(admin), { personId: solo.id, linkId: 'nope' })).rejects.toBeInstanceOf(Refused);

  // The owner keeps the way back through the recovery code: their link is never cut, but a withdrawal is lifted for them.
  await prisma.sso_identity.update({ where: { id: ownerLink.id }, data: { revoked_at: new Date() } });
  await expect(restoreSsoLink(ctx, actor(admin), { personId: ownerPerson.id, linkId: ownerLink.id })).resolves.toMatchObject({
    linkId: ownerLink.id,
  });

  // Nobody restores their own link, not even after a withdrawal by someone else.
  await prisma.sso_identity.update({ where: { id: selfLink.id }, data: { revoked_at: new Date() } });
  await expect(restoreSsoLink(ctx, actor(admin), { personId: admin.id, linkId: selfLink.id })).rejects.toMatchObject({
    status: 403,
  });

  expect((await checkAuditIntegrity(ctx)).chain.ok).toBe(true);
});

it('keepsTheOtherLinkAloneAndPrunesOnlyWhatLeavesAWayIn', async () => {
  const ctx = context();
  const admin = await makePerson('Admin Person', 'admin', true);

  // Two links, no key and no word: either one may go, the other stays as the way in and is untouched.
  const twin = await makePerson('Zwei Wege', 'technician');
  const first = await makeLink(twin.id, 'sub-first');
  const second = await makeLink(twin.id, 'sub-second');
  await revokeSsoLink(ctx, actor(admin), { personId: twin.id, linkId: first.id });
  expect((await prisma.sso_identity.findUniqueOrThrow({ where: { id: first.id } })).revoked_at).not.toBeNull();
  expect((await prisma.sso_identity.findUniqueOrThrow({ where: { id: second.id } })).revoked_at).toBeNull();
  await expect(revokeSsoLink(ctx, actor(admin), { personId: twin.id, linkId: second.id })).rejects.toThrow(
    /keinen Weg mehr hinein/,
  );

  // Two admins who cut two last links at the same moment: the lock lets one through, the other is refused.
  const pair = await makePerson('Gleichzeitig', 'technician');
  const left = await makeLink(pair.id, 'sub-left');
  const right = await makeLink(pair.id, 'sub-right');
  const results = await Promise.allSettled([
    revokeSsoLink(ctx, actor(admin), { personId: pair.id, linkId: left.id }),
    revokeSsoLink(ctx, actor(admin), { personId: pair.id, linkId: right.id }),
  ]);
  expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
  expect(results.filter((result) => result.status === 'rejected')).toHaveLength(1);
  expect(await prisma.sso_identity.count({ where: { person_id: pair.id, revoked_at: null } })).toBe(1);

  // A locked account may lose its only link when an open word remains; the account stays locked.
  const locked = await prisma.person.create({
    data: { name: 'Gesperrt Person', role: 'technician', state: 'disabled', created_at: new Date() },
  });
  const lockedLink = await makeLink(locked.id, 'sub-locked');
  await giveWord(locked.id);
  await revokeSsoLink(ctx, actor(admin), { personId: locked.id, linkId: lockedLink.id });
  expect((await prisma.person.findUniqueOrThrow({ where: { id: locked.id } })).state).toBe('disabled');
  expect((await prisma.sso_identity.findUniqueOrThrow({ where: { id: lockedLink.id } })).revoked_at).not.toBeNull();

  expect((await checkAuditIntegrity(ctx)).chain.ok).toBe(true);
});
