import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { SsoConfigError, getSsoPublicStatus, readSsoConfig, readSsoOff } from './config';
import {
  OidcError,
  buildAuthorizationUrl,
  generatePkce,
  verifyIdToken,
  type JwksDocument,
} from './oidc';
import { SsoStateStore } from './store';

function makeRsaFixtures(kid = 'rsa-test-1') {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk = { ...publicKey.export({ format: 'jwk' }), kid, use: 'sig', alg: 'RS256' };
  const jwks: JwksDocument = { keys: [jwk as JwksDocument['keys'][number]] };

  const signJwt = (payload: Record<string, unknown>, headerOverrides: Record<string, unknown> = {}) => {
    const header = { alg: 'RS256', typ: 'JWT', kid, ...headerOverrides };
    const h = Buffer.from(JSON.stringify(header)).toString('base64url');
    const p = Buffer.from(JSON.stringify(payload)).toString('base64url');
    const sig = sign('sha256', Buffer.from(`${h}.${p}`, 'ascii'), privateKey).toString('base64url');
    return `${h}.${p}.${sig}`;
  };

  return { jwks, signJwt };
}

function makeEcFixtures(kid = 'ec-test-1') {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwk = { ...publicKey.export({ format: 'jwk' }), kid, use: 'sig', alg: 'ES256' };
  const jwks: JwksDocument = { keys: [jwk as JwksDocument['keys'][number]] };

  const signJwt = (payload: Record<string, unknown>) => {
    const header = { alg: 'ES256', typ: 'JWT', kid };
    const h = Buffer.from(JSON.stringify(header)).toString('base64url');
    const p = Buffer.from(JSON.stringify(payload)).toString('base64url');
    const sig = sign('sha256', Buffer.from(`${h}.${p}`, 'ascii'), {
      key: privateKey,
      dsaEncoding: 'ieee-p1363',
    }).toString('base64url');
    return `${h}.${p}.${sig}`;
  };

  return { jwks, signJwt };
}

describe('SSO config and public status', () => {
  it('stays disabled cleanly when no SSO variables are configured', () => {
    expect(readSsoConfig({})).toBeNull();
    expect(getSsoPublicStatus({})).toMatchObject({ enabled: false, configured: false });
  });

  it('rejects insecure non-localhost HTTP issuer and owner mappings, and never leaks secrets', () => {
    const base = {
      CONSOLE_ORIGIN: 'https://wartung.example.cloud',
      SSO_ISSUER_URL: 'https://login.microsoftonline.com/tenant-1/v2.0',
      SSO_CLIENT_ID: 'client-123',
      SSO_CLIENT_SECRET: 'super-secret-value',
      SSO_GROUP_ROLE_MAP: 'Group-A=admin,Group-B=auditor',
      SSO_PROVIDER_NAME: 'Microsoft Entra ID',
    };

    const config = readSsoConfig(base);
    expect(config).not.toBeNull();
    expect(config!.redirectUri).toBe('https://wartung.example.cloud/api/auth/sso/callback');
    expect(config!.stepUpPasskey).toBe(true);

    const status = getSsoPublicStatus(base);
    expect(status).toMatchObject({
      enabled: true,
      providerName: 'Microsoft Entra ID',
      issuerHost: 'login.microsoftonline.com',
      groupMappingCount: 2,
      stepUpPasskey: true,
    });
    expect(JSON.stringify(status)).not.toContain('super-secret-value');

    expect(() => readSsoConfig({ ...base, SSO_ISSUER_URL: 'http://idp.corp.example' })).toThrow(SsoConfigError);
    expect(() => readSsoConfig({ ...base, SSO_GROUP_ROLE_MAP: 'Group-A=owner' })).toThrow();
  });
});

describe('OIDC PKCE, authorization URL and ID token verification', () => {
  const ISSUER = 'https://idp.example.test/v2.0';
  const AUD = 'wartung-console-client';
  const NONCE = 'nonce-abc-123';
  const NOW = 1_800_000_000;

  it('generates RFC 7636 S256 PKCE verifier/challenge and builds auth URL', () => {
    const pkce = generatePkce();
    expect(pkce.codeChallengeMethod).toBe('S256');
    expect(pkce.codeVerifier.length).toBeGreaterThanOrEqual(43);
    const expected = createHash('sha256').update(pkce.codeVerifier, 'ascii').digest('base64url');
    expect(pkce.codeChallenge).toBe(expected);

    const config = readSsoConfig({
      CONSOLE_ORIGIN: 'https://wartung.example.cloud',
      SSO_ISSUER_URL: ISSUER,
      SSO_CLIENT_ID: AUD,
      SSO_GROUP_ROLE_MAP: 'Tech=technician',
    })!;
    const url = new URL(
      buildAuthorizationUrl(
        config,
        {
          issuer: ISSUER,
          authorization_endpoint: `${ISSUER}/authorize`,
          token_endpoint: `${ISSUER}/token`,
          jwks_uri: `${ISSUER}/jwks`,
        },
        { state: 'st-1', nonce: NONCE, codeChallenge: pkce.codeChallenge },
      ),
    );
    expect(url.searchParams.get('response_type')).toBe('code');
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(url.searchParams.get('code_challenge')).toBe(pkce.codeChallenge);
    expect(url.searchParams.get('state')).toBe('st-1');
    expect(url.searchParams.get('nonce')).toBe(NONCE);
  });

  it('accepts valid RS256 and ES256 ID tokens', () => {
    const rsa = makeRsaFixtures();
    const rsaToken = rsa.signJwt({
      iss: ISSUER,
      sub: 'user-42',
      aud: AUD,
      exp: NOW + 600,
      iat: NOW - 10,
      nonce: NONCE,
      groups: ['Wartung-Admins'],
    });
    const rsaClaims = verifyIdToken(rsaToken, {
      issuer: ISSUER,
      audience: AUD,
      expectedNonce: NONCE,
      jwks: rsa.jwks,
      nowSeconds: NOW,
    });
    expect(rsaClaims.sub).toBe('user-42');

    const ec = makeEcFixtures();
    const ecToken = ec.signJwt({
      iss: ISSUER,
      sub: 'user-ec-9',
      aud: [AUD, 'other-api'],
      azp: AUD,
      exp: NOW + 600,
      nonce: NONCE,
    });
    const ecClaims = verifyIdToken(ecToken, {
      issuer: ISSUER,
      audience: AUD,
      expectedNonce: NONCE,
      jwks: ec.jwks,
      nowSeconds: NOW,
    });
    expect(ecClaims.sub).toBe('user-ec-9');
  });

  it('rejects wrong audience, expired token, wrong nonce, alg=none, tampered signature and missing kid', () => {
    const { jwks, signJwt } = makeRsaFixtures();
    const basePayload = { iss: ISSUER, sub: 'u-1', aud: AUD, exp: NOW + 600, nonce: NONCE };
    const check = (token: string, expectedCode: OidcError['code']) => {
      try {
        verifyIdToken(token, { issuer: ISSUER, audience: AUD, expectedNonce: NONCE, jwks, nowSeconds: NOW });
        throw new Error(`Expected OidcError(${expectedCode})`);
      } catch (err) {
        expect(err).toBeInstanceOf(OidcError);
        expect((err as OidcError).code).toBe(expectedCode);
      }
    };

    check(signJwt({ ...basePayload, aud: 'wrong-client' }), 'invalid_audience');
    check(signJwt({ ...basePayload, aud: [AUD, 'second-aud'] }), 'invalid_audience');
    check(signJwt({ ...basePayload, exp: NOW - 120 }), 'expired_token');
    check(signJwt({ ...basePayload, nbf: NOW + 300 }), 'token_not_yet_valid');
    check(signJwt({ ...basePayload, iss: 'https://evil.example' }), 'invalid_issuer');
    check(signJwt({ ...basePayload, nonce: 'wrong-nonce' }), 'invalid_nonce');
    check(signJwt({ ...basePayload, nonce: undefined }), 'invalid_nonce');
    check(signJwt(basePayload, { alg: 'none' }), 'unsupported_alg');
    check(signJwt(basePayload, { alg: 'HS256' }), 'unsupported_alg');
    check(signJwt(basePayload, { kid: 'unknown-kid' }), 'jwks_key_missing');

    // Tampered payload breaks cryptographic signature
    const valid = signJwt(basePayload).split('.');
    const tamperedPayload = Buffer.from(JSON.stringify({ ...basePayload, sub: 'admin-hijack' })).toString('base64url');
    check(`${valid[0]}.${tamperedPayload}.${valid[2]}`, 'invalid_signature');
  });

  it('enforces single-use transaction state and replay-nonce protection', () => {
    let clock = 1_000_000;
    const store = new SsoStateStore(() => clock);
    const id = store.put({ state: 'st-1', nonce: 'n-1', codeVerifier: 'v-1' });
    expect(store.take(id)).toMatchObject({ state: 'st-1', nonce: 'n-1' });
    expect(store.take(id)).toBeNull();

    // Nonce replay must be blocked
    expect(store.consumeNonce('n-1')).toBe(true);
    expect(store.consumeNonce('n-1')).toBe(false);

    // Expired flow cannot be taken
    const id2 = store.put({ state: 'st-2', nonce: 'n-2', codeVerifier: 'v-2' });
    clock += 6 * 60_000;
    expect(store.take(id2)).toBeNull();
  });
});

describe('readSsoOff', () => {
  const configured = {
    CONSOLE_ORIGIN: 'https://wartung.example.cloud',
    SSO_ISSUER_URL: 'https://login.microsoftonline.com/tenant-1/v2.0',
    SSO_CLIENT_ID: 'client-123',
    SSO_GROUP_ROLE_MAP: 'Group-A=admin,Group-B=auditor',
  };

  it('is null while the domain sign-in works', () => {
    expect(readSsoOff(configured)).toBeNull();
  });

  it('says which case it is while the sign-in is off, where the public status says only off', () => {
    expect(readSsoOff({})).toEqual({ reason: 'not_configured', problem: null });
    expect(readSsoOff({ ...configured, SSO_ENABLED: 'false' })).toEqual({ reason: 'off', problem: null });

    const broken = { ...configured, SSO_ISSUER_URL: 'http://idp.corp.example' };
    const invalid = readSsoOff(broken);
    expect(invalid?.reason).toBe('invalid');
    expect(invalid?.problem).toContain('SSO_ISSUER_URL');
    expect(getSsoPublicStatus(broken)).toMatchObject({ enabled: false, configured: false });
  });

  it('names the setting a wrong group mapping is in, and nothing of a secret', () => {
    const invalid = readSsoOff({ ...configured, SSO_GROUP_ROLE_MAP: 'Group-A=owner', SSO_CLIENT_SECRET: 'super-secret-value' });
    expect(invalid?.reason).toBe('invalid');
    expect(invalid?.problem).toContain('SSO_GROUP_ROLE_MAP');
    expect(invalid?.problem).not.toContain('super-secret-value');
  });
});
