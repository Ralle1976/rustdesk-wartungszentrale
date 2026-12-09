import { generateKeyPairSync, sign } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { PrismaPg } from '@prisma/adapter-pg';
import { Client, type Pool } from 'pg';
import { PrismaClient } from '../../generated/prisma/client';
import { rolledOut, resetLedger, type Anchors } from '../../../tests/db/helpers';
import { startTestDb, testPool, type TestDb } from '../../../tests/db/testdb';
import { Challenges } from '../auth/challenges';
import type { Context } from '../auth/context';
import { LoginLimits } from '../auth/limits';
import { Refused } from '../auth/route';
import { SSO_FLOW_COOKIE, type SignedIn } from '../auth/sessions';
import { assignDeviceTenant, createCustomerTenant, listAdminDevices, updateDeviceState } from '../admin/devices';
import { listAdminUsers } from '../admin/users';
import { changeUserRole, changeUserState, inviteEnterpriseUser, resetUserPasskeys } from '../admin/userActions';
import { exportAuditLedger } from '../audit/export';
import { checkAuditIntegrity, queryAuditLedger } from '../audit/service';
import { parseGroupRoleMap } from './groupMapping';
import { clearDiscoveryCache, type FetchLike, type JwksDocument } from './oidc';
import { beginSsoLogin, finishSsoCallback } from './service';
import { SsoStateStore } from './store';
import type { SsoConfig } from './config';

let db!: TestDb;
let owner!: Client;
let pool!: Pool;
let prisma!: PrismaClient;
let anchors!: Anchors;

const ISSUER = 'https://idp.corp.test/v2.0';
const CLIENT_ID = 'wartung-enterprise';
const CONSOLE = {
  origin: 'http://localhost:3100',
  rpId: 'localhost',
  rpName: 'Wartungszentrale',
  requireHardwareKey: true,
  allowWebRecovery: true,
};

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
  await owner.query("DELETE FROM public.tenant WHERE kind <> 'internal'");
});

function makeContext(): Context {
  return { pool, prisma, anchors, console: CONSOLE, challenges: new Challenges(), limits: new LoginLimits() };
}

function makeMockIdp(groups: string[], subject = 'entra-sub-1', name = 'Clara Audit') {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const kid = 'idp-key-1';
  const jwks: JwksDocument = {
    keys: [{ ...(publicKey.export({ format: 'jwk' }) as JwksDocument['keys'][number]), kid, use: 'sig', alg: 'RS256' }],
  };

  let capturedNonce = '';
  let capturedVerifier = '';

  const signToken = (nonce: string) => {
    const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid })).toString('base64url');
    const nowSec = Math.floor(Date.now() / 1000);
    const payload = Buffer.from(
      JSON.stringify({
        iss: ISSUER,
        sub: subject,
        aud: CLIENT_ID,
        exp: nowSec + 300,
        iat: nowSec,
        nonce,
        name,
        email: 'clara@corp.test',
        groups,
      }),
    ).toString('base64url');
    const sig = sign('sha256', Buffer.from(`${header}.${payload}`, 'ascii'), privateKey).toString('base64url');
    return `${header}.${payload}.${sig}`;
  };

  const fetcher: FetchLike = async (input, init) => {
    const url = typeof input === 'string' ? input : input.toString();
    if (url === `${ISSUER}/.well-known/openid-configuration`) {
      return Response.json({
        issuer: ISSUER,
        authorization_endpoint: `${ISSUER}/authorize`,
        token_endpoint: `${ISSUER}/token`,
        jwks_uri: `${ISSUER}/jwks`,
      });
    }
    if (url === `${ISSUER}/token`) {
      const form = new URLSearchParams(String(init?.body ?? ''));
      capturedVerifier = form.get('code_verifier') ?? '';
      return Response.json({ id_token: signToken(capturedNonce), token_type: 'Bearer' });
    }
    if (url === `${ISSUER}/jwks`) {
      return Response.json(jwks);
    }
    return new Response('not found', { status: 404 });
  };

  return {
    fetcher,
    setNonce(n: string) {
      capturedNonce = n;
    },
    getVerifier() {
      return capturedVerifier;
    },
  };
}

const ssoConfig = (stepUpPasskey = true): SsoConfig => ({
  providerName: 'Microsoft Entra ID',
  issuerUrl: ISSUER,
  clientId: CLIENT_ID,
  clientSecret: null,
  redirectUri: `${CONSOLE.origin}/api/auth/sso/callback`,
  scopes: 'openid profile email',
  groupsClaims: ['groups', 'roles'],
  groupRoleMap: parseGroupRoleMap('Wartung-Admins=admin,Wartung-Tech=technician,Wartung-Audit=auditor'),
  stepUpPasskey,
});

it('sso_provisionsAuditorFromDomainGroupAndEnforcesStepUpAndFailClosed', async () => {
  const ctx = makeContext();
  const store = new SsoStateStore();
  const idp = makeMockIdp(['Wartung-Audit'], 'sub-audit-1', 'Clara Auditor');

  // 1. Begin login -> redirect to IdP with PKCE + state + nonce + HttpOnly Lax cookie
  const start = await beginSsoLogin(
    new Request(`${CONSOLE.origin}/api/auth/sso/login`, { headers: { 'x-real-ip': '203.0.113.10' } }),
    ctx,
    { config: ssoConfig(true), store, fetcher: idp.fetcher },
  );
  expect(start.status).toBe(302);
  const authLocation = new URL(start.headers.get('location')!);
  expect(authLocation.searchParams.get('code_challenge_method')).toBe('S256');
  const state = authLocation.searchParams.get('state')!;
  const nonce = authLocation.searchParams.get('nonce')!;
  idp.setNonce(nonce);

  const flowCookie = /__Host-wartung-sso=([0-9a-f]{32})/.exec(start.headers.get('set-cookie') ?? '')?.[1];
  expect(flowCookie).toBeDefined();
  expect(start.headers.get('set-cookie')).toContain('SameSite=Lax');

  // 2. Callback succeeds, provisions person as auditor + sso_identity + session with verified_at = null (step-up)
  const done = await finishSsoCallback(
    new Request(`${CONSOLE.origin}/api/auth/sso/callback?code=auth-code-1&state=${encodeURIComponent(state)}`, {
      headers: { cookie: `${SSO_FLOW_COOKIE}=${flowCookie}`, 'x-real-ip': '203.0.113.10' },
    }),
    ctx,
    { config: ssoConfig(true), store, fetcher: idp.fetcher },
  );
  expect(done.status).toBe(200);
  expect(idp.getVerifier().length).toBeGreaterThanOrEqual(43);

  const users = await listAdminUsers(ctx);
  expect(users.users).toHaveLength(1);
  expect(users.users[0]).toMatchObject({ name: 'Clara Auditor', role: 'auditor', state: 'active' });
  expect(users.users[0].ssoLinks[0]).toMatchObject({ provider: 'Microsoft Entra ID', mappedGroups: ['Wartung-Audit'] });

  const session = await prisma.console_session.findFirstOrThrow({ where: { person_id: users.users[0].id } });
  expect(session.verified_at).toBeNull();

  // 3. Replaying the exact same callback flow fails closed
  const replay = await finishSsoCallback(
    new Request(`${CONSOLE.origin}/api/auth/sso/callback?code=auth-code-1&state=${encodeURIComponent(state)}`, {
      headers: { cookie: `${SSO_FLOW_COOKIE}=${flowCookie}`, 'x-real-ip': '203.0.113.10' },
    }),
    ctx,
    { config: ssoConfig(true), store, fetcher: idp.fetcher },
  );
  expect(replay.status).toBe(302);
  expect(replay.headers.get('location')).toContain('sso_error=flow_expired');

  // 4. Unknown AD group is rejected fail-closed and writes sso_login_denied
  const unknownIdp = makeMockIdp(['Unrelated-Group'], 'sub-unauth-2', 'Fremder Nutzer');
  const start2 = await beginSsoLogin(
    new Request(`${CONSOLE.origin}/api/auth/sso/login`, { headers: { 'x-real-ip': '203.0.113.11' } }),
    ctx,
    { config: ssoConfig(true), store, fetcher: unknownIdp.fetcher },
  );
  const auth2 = new URL(start2.headers.get('location')!);
  unknownIdp.setNonce(auth2.searchParams.get('nonce')!);
  const flow2 = /__Host-wartung-sso=([0-9a-f]{32})/.exec(start2.headers.get('set-cookie') ?? '')?.[1] ?? '';
  const denied = await finishSsoCallback(
    new Request(`${CONSOLE.origin}/api/auth/sso/callback?code=c2&state=${encodeURIComponent(auth2.searchParams.get('state')!)}`, {
      headers: { cookie: `${SSO_FLOW_COOKIE}=${flow2}`, 'x-real-ip': '203.0.113.11' },
    }),
    ctx,
    { config: ssoConfig(true), store, fetcher: unknownIdp.fetcher },
  );
  expect(denied.status).toBe(302);
  expect(denied.headers.get('location')).toContain('sso_error=no_group');
  expect(await prisma.person.count()).toBe(1);
});

it('adminAndAudit_fullLifecycleWritesImmutableLedgerAndAuditsExports', async () => {
  const ctx = makeContext();
  const ownerRow = await prisma.person.create({
    data: { name: 'Chef', role: 'owner', state: 'active', created_at: new Date() },
  });
  const meOwner: SignedIn = { personId: ownerRow.id, name: ownerRow.name, role: 'owner', sessionId: 's-1', verifiedAt: new Date() };

  // Create tenant & assign pending device
  const tenantRes = await createCustomerTenant(ctx, meOwner, { name: 'Nordwerk GmbH' });
  const device = await prisma.device.create({
    data: {
      rustdesk_id: '777888999',
      device_uuid: 'dGVzdC11dWlkLTE=',
      zone: 'kunden',
      state: 'pending',
      hostname: 'NORD-PC-01',
      os: 'Windows 11 Pro',
      first_seen_at: new Date(),
      last_seen_at: new Date(),
    },
  });

  await assignDeviceTenant(ctx, meOwner, { deviceId: device.id, tenantId: tenantRes.tenant.id });
  // A device that is not waiting keeps its state: assigning it again would unlock it behind the back of the operator.
  await expect(assignDeviceTenant(ctx, meOwner, { deviceId: device.id, tenantId: tenantRes.tenant.id })).rejects.toBeInstanceOf(Refused);
  await updateDeviceState(ctx, meOwner, { deviceId: device.id, state: 'disabled' });
  await updateDeviceState(ctx, meOwner, { deviceId: device.id, state: 'active' });

  const devView = await listAdminDevices(ctx);
  expect(devView.summary.online).toBe(1);
  expect(devView.devices[0]).toMatchObject({ hostname: 'NORD-PC-01', state: 'active', tenantName: 'Nordwerk GmbH' });

  // Invite auditor, verify owner escalation is blocked, change role & disable
  const invited = await inviteEnterpriseUser(ctx, meOwner, { name: 'Audit Max', role: 'auditor' });
  expect(invited.person.role).toBe('auditor');
  await expect(changeUserRole(ctx, meOwner, { personId: invited.person.id, role: 'owner' })).rejects.toBeInstanceOf(Refused);
  await changeUserRole(ctx, meOwner, { personId: invited.person.id, role: 'technician' });
  await changeUserState(ctx, meOwner, { personId: invited.person.id, state: 'disabled' });

  // A locked account without a key and without a domain link comes back with a new word: the word is the way back.
  const locked = await inviteEnterpriseUser(ctx, meOwner, { name: 'Ohne Zugang', role: 'technician' });
  await changeUserState(ctx, meOwner, { personId: locked.person.id, state: 'disabled' });
  // The word of the invitation is gone with the lock: without a new word there is no way back.
  await expect(changeUserState(ctx, meOwner, { personId: locked.person.id, state: 'active' })).rejects.toBeInstanceOf(Refused);
  await resetUserPasskeys(ctx, meOwner, { personId: locked.person.id });
  await changeUserState(ctx, meOwner, { personId: locked.person.id, state: 'active' });

  // Auditor can export CSV + JSON, technician cannot
  const meAuditor: SignedIn = { personId: invited.person.id, name: 'Audit Max', role: 'auditor', sessionId: 's-2', verifiedAt: null };
  const meTech: SignedIn = { personId: invited.person.id, name: 'Tech Max', role: 'technician', sessionId: 's-3', verifiedAt: null };
  await expect(exportAuditLedger(ctx, meTech, {}, 'csv')).rejects.toBeInstanceOf(Refused);

  const exported = await exportAuditLedger(ctx, meAuditor, { kind: 'ADMIN' }, 'csv');
  expect(exported.body).toContain('device_assign');
  expect(exported.exportedCount).toBeGreaterThanOrEqual(5);

  // Export itself is recorded in ledger_entry and chain verifies 100% intact
  const queried = await queryAuditLedger(pool, { action: 'audit_export' });
  expect(queried.entries).toHaveLength(1);
  expect(queried.entries[0].actor).toBe('Audit Max');

  const integrity = await checkAuditIntegrity(ctx);
  expect(integrity.chain.ok).toBe(true);
  expect(integrity.anchor.status).toBe('ok');
});
