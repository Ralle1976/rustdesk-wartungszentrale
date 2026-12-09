import { generateKeyPairSync, sign } from 'node:crypto';
import type { Pool } from 'pg';
import type { PrismaClient } from '../../src/generated/prisma/client';
import { Challenges } from '../../src/features/auth/challenges';
import type { Context } from '../../src/features/auth/context';
import { LoginLimits } from '../../src/features/auth/limits';
import type { AnchorSource } from '../../src/features/ledger/ledger';
import type { SsoConfig } from '../../src/features/sso/config';
import { parseGroupRoleMap } from '../../src/features/sso/groupMapping';
import type { FetchLike, JwksDocument } from '../../src/features/sso/oidc';

// The pieces of a domain login for the DB suites: a console context with the test database, a mock identity provider
// that signs its tokens with a fresh RSA key, and the SSO configuration the routes read. Both SSO suites share them,
// so that a rule is proven against the same setup.
export const SSO_ISSUER = 'https://idp.corp.test/v2.0';
export const SSO_CLIENT_ID = 'wartung-enterprise';
export const SSO_CONSOLE = {
  origin: 'http://localhost:3100',
  rpId: 'localhost',
  rpName: 'Wartungszentrale',
  requireHardwareKey: true,
  allowWebRecovery: true,
};

export function makeSsoContext(deps: { pool: Pool; prisma: PrismaClient; anchors: AnchorSource }): Context {
  return {
    pool: deps.pool,
    prisma: deps.prisma,
    anchors: deps.anchors,
    console: SSO_CONSOLE,
    challenges: new Challenges(),
    limits: new LoginLimits(),
  };
}

export function makeMockIdp(groups: string[], subject = 'entra-sub-1', name = 'Clara Audit') {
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
        iss: SSO_ISSUER,
        sub: subject,
        aud: SSO_CLIENT_ID,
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
    if (url === `${SSO_ISSUER}/.well-known/openid-configuration`) {
      return Response.json({
        issuer: SSO_ISSUER,
        authorization_endpoint: `${SSO_ISSUER}/authorize`,
        token_endpoint: `${SSO_ISSUER}/token`,
        jwks_uri: `${SSO_ISSUER}/jwks`,
      });
    }
    if (url === `${SSO_ISSUER}/token`) {
      const form = new URLSearchParams(String(init?.body ?? ''));
      capturedVerifier = form.get('code_verifier') ?? '';
      return Response.json({ id_token: signToken(capturedNonce), token_type: 'Bearer' });
    }
    if (url === `${SSO_ISSUER}/jwks`) {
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

export const ssoConfig = (stepUpPasskey = true): SsoConfig => ({
  providerName: 'Microsoft Entra ID',
  issuerUrl: SSO_ISSUER,
  clientId: SSO_CLIENT_ID,
  clientSecret: null,
  redirectUri: `${SSO_CONSOLE.origin}/api/auth/sso/callback`,
  scopes: 'openid profile email',
  groupsClaims: ['groups', 'roles'],
  groupRoleMap: parseGroupRoleMap('Wartung-Admins=admin,Wartung-Tech=technician,Wartung-Audit=auditor'),
  stepUpPasskey,
});
