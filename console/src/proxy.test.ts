import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import * as proxyModule from './proxy';

const { proxy } = proxyModule;

// Without a server: NextRequest and NextResponse are plain classes of the framework here.
const ORIGIN = 'https://wartung.example.cloud';
const DEVICES = 'wartung-dev-kunden.example.cloud';

const get = (path: string, headers: Record<string, string> = {}) => proxy(new NextRequest(`${ORIGIN}${path}`, { headers }));
const post = (path: string, headers: Record<string, string> = {}) => proxy(new NextRequest(`${ORIGIN}${path}`, { method: 'POST', headers }));

beforeEach(() => {
  vi.stubEnv('CONSOLE_ORIGIN', ORIGIN);
  vi.stubEnv('DEVICE_ZONES', `${DEVICES}=kunden`);
});
afterEach(() => vi.unstubAllEnvs());

describe('proxy', () => {
  it('proxy_closesTheImageOptimizer', () => {
    // The route and everything below it, the form with a trailing slash included.
    for (const path of ['/_next/image?url=%2Fx&w=64&q=75', '/_next/image/', '/_next/image/x']) {
      const closed = get(path);
      expect(closed.status).toBe(404);
      expect(closed.headers.get('x-content-type-options')).toBe('nosniff');
    }
  });

  it('proxy_passesThePageThroughWithANonce', () => {
    const page = get('/');
    expect(page.status).toBe(200);
    expect(page.headers.get('x-middleware-next')).toBe('1');
    expect(page.headers.get('content-security-policy')).toMatch(/script-src 'self' 'nonce-[A-Za-z0-9+/=]{24}' 'strict-dynamic'/);
    expect(page.headers.get('strict-transport-security')).toBe('max-age=63072000');
  });

  it('proxy_givesEveryRequestANonceOfItsOwn', () => {
    expect(get('/').headers.get('content-security-policy')).not.toBe(get('/').headers.get('content-security-policy'));
  });

  it('proxy_namesThePathThatWasAskedFor', () => {
    // The page of an unknown path reads it to show the address. Whatever a client sends under this name is replaced.
    const page = get('/kein/solcher/pfad', { 'x-requested-path': '/gelogen' });
    expect(page.headers.get('x-middleware-override-headers')?.split(',')).toContain('x-requested-path');
    expect(page.headers.get('x-middleware-request-x-requested-path')).toBe('/kein/solcher/pfad');
  });

  it('proxy_runsOnEveryPath', () => {
    // No matcher: a path outside the proxy would be a way around the check of the origin.
    expect((proxyModule as { config?: unknown }).config).toBeUndefined();
    expect(get('/_next/static/chunks/main.js').headers.get('x-content-type-options')).toBe('nosniff');
  });

  it('proxy_refusesAChangeWithoutAnOrigin', () => {
    const refused = post('/anmeldung/verify');
    expect(refused.status).toBe(403);
    expect(refused.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
  });

  it('proxy_refusesAChangeFromAnotherOrigin', () => {
    expect(post('/anmeldung/verify', { origin: 'https://boese.example' }).status).toBe(403);
    expect(post('/anmeldung/verify', { origin: 'null' }).status).toBe(403);
  });

  it('proxy_passesAChangeFromTheConsole', () => {
    expect(post('/anmeldung/verify', { origin: ORIGIN }).status).toBe(200);
  });

  it('proxy_refusesTheConsoleOnAZoneHost', () => {
    // A zone host name belongs to the device interface. The console may not answer there:
    // the check of the origin does not run on a zone host name.
    const onZone = new NextRequest(`${ORIGIN}/anmeldung/verify`, { method: 'POST', headers: { host: DEVICES } });
    expect(proxy(onZone).status).toBe(404);
    const page = new NextRequest(`${ORIGIN}/geraete`, { headers: { host: DEVICES } });
    expect(proxy(page).status).toBe(404);
  });

  it('proxy_refusesAChangeOnAZoneHostWithoutAnOrigin', () => {
    // The way an attacker would try it: a form post from another site to the zone host name.
    const signOut = new NextRequest(`${ORIGIN}/abmelden`, { method: 'POST', headers: { host: DEVICES } });
    expect(proxy(signOut).status).toBe(404);
  });

  it('proxy_leavesTheDeviceInterfaceToStage2b', () => {
    // The RustDesk client sends no Origin; its routes take the zone from the Host header and get the headers all the same.
    const report = post('/api/heartbeat', { host: DEVICES });
    expect(report.status).toBe(200);
    expect(report.headers.get('x-middleware-next')).toBe('1');
    expect(report.headers.get('x-content-type-options')).toBe('nosniff');
  });

  it('proxy_refusesDevicePathWithoutOriginOnConsoleHost', () => {
    // On the console host name, even a device path must pass the origin check.
    expect(post('/api/heartbeat').status).toBe(403);
  });

  it('proxy_closesWebRecoveryByDefaultAndOpensOnlyWithOne', () => {
    expect(get('/wiederherstellung').status).toBe(404);
    expect(get('/wiederherstellung').headers.get('x-content-type-options')).toBe('nosniff');
    expect(post('/wiederherstellung/options', { origin: ORIGIN }).status).toBe(404);
    expect(post('/wiederherstellung/verify', { origin: ORIGIN }).status).toBe(404);

    vi.stubEnv('ALLOW_WEB_RECOVERY', '0');
    expect(get('/wiederherstellung').status).toBe(404);
    expect(post('/wiederherstellung/options', { origin: ORIGIN }).status).toBe(404);

    vi.stubEnv('ALLOW_WEB_RECOVERY', '1');
    expect(get('/wiederherstellung').status).toBe(200);
    expect(post('/wiederherstellung/options', { origin: ORIGIN }).status).toBe(200);
  });
});
