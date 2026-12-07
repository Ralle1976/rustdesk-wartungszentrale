import { describe, expect, it } from 'vitest';
import { STRICT_HEADERS, contentSecurityPolicy, hostName, newNonce, originAllowed, securityHeaders } from './headers';

const CONSOLE = 'https://wartung.example.cloud';

describe('security headers', () => {
  it('contentSecurityPolicy_namesTheConsoleAsTheOnlySource', () => {
    const policy = contentSecurityPolicy('AbC=', '');
    expect(policy).toContain("script-src 'self' 'nonce-AbC=' 'strict-dynamic'");
    expect(policy).toContain("style-src 'self' 'nonce-AbC='");
    for (const directive of ["default-src 'none'", "connect-src 'self'", "object-src 'none'", "base-uri 'none'", "form-action 'self'", "frame-ancestors 'none'"]) {
      expect(policy).toContain(directive);
    }
    // Nothing inline without the nonce, and nothing that would rewrite the calls of the tests on http://localhost.
    expect(policy).not.toContain('unsafe-inline');
    expect(policy).not.toContain('upgrade-insecure-requests');
  });

  it('contentSecurityPolicy_namesTheGatewayAsTheOnlyPlaceTheLineMayGo', () => {
    // The frames of the desk leave the console, so the policy has to name the door they go through.
    expect(contentSecurityPolicy('AbC=', 'wss://gateway.example/desk')).toContain("connect-src 'self' wss://gateway.example");
    expect(contentSecurityPolicy('AbC=', 'ws://127.0.0.1:3110')).toContain("connect-src 'self' ws://127.0.0.1:3110");
    // An address that is no address opens nothing.
    expect(contentSecurityPolicy('AbC=', 'keine-adresse')).toContain("connect-src 'self'");
  });

  it('securityHeaders_setsThePolicyAndTheFiveFixedHeaders', () => {
    expect(securityHeaders('AbC=')).toEqual({
      ...STRICT_HEADERS,
      'content-security-policy': contentSecurityPolicy('AbC='),
    });
    expect(Object.keys(STRICT_HEADERS).sort()).toEqual([
      'permissions-policy', 'referrer-policy', 'strict-transport-security', 'x-content-type-options', 'x-frame-options',
    ]);
    expect(STRICT_HEADERS['permissions-policy']).toContain('publickey-credentials-get=(self)');
    expect(STRICT_HEADERS['permissions-policy']).toContain('camera=()');
  });

  it('newNonce_isNewForEveryCall', () => {
    expect(newNonce()).toMatch(/^[A-Za-z0-9+/=]{24}$/);
    expect(newNonce()).not.toBe(newNonce());
  });

  it('originAllowed_passesReadsAndTheOriginOfTheConsole', () => {
    expect(originAllowed('GET', null, CONSOLE)).toBe(true);
    expect(originAllowed('HEAD', 'https://boese.example', CONSOLE)).toBe(true);
    expect(originAllowed('OPTIONS', null, CONSOLE)).toBe(true);
    expect(originAllowed('POST', CONSOLE, CONSOLE)).toBe(true);
  });

  it('originAllowed_refusesAChangeWithoutTheOriginOfTheConsole', () => {
    expect(originAllowed('POST', null, CONSOLE)).toBe(false);
    expect(originAllowed('PUT', 'https://boese.example', CONSOLE)).toBe(false);
    expect(originAllowed('DELETE', 'null', CONSOLE)).toBe(false);
    expect(originAllowed('post', CONSOLE, CONSOLE)).toBe(true);
  });

  it('hostName_readsLowerCaseWithoutAPort', () => {
    expect(hostName('Wartung-Dev-Kunden.example.cloud:443')).toBe('wartung-dev-kunden.example.cloud');
    expect(hostName('a.example, b.example')).toBe('a.example');
    expect(hostName(null)).toBe('');
  });
});
