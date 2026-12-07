import { expect, test } from '@playwright/test';
import { DEVICE_HOST, WITH_RULE, raw } from './harness';

const DEVICE = { host: DEVICE_HOST, 'content-type': 'application/json' };
const HEARTBEAT = '{"id":"410200399","uuid":"c3RhZ2UzLXNjaHV0ei0x"}';

test('schutz_everyAnswerCarriesTheSecurityHeaders', async () => {
  const page = await raw(3100, 'GET', '/anmeldung');
  expect(page.status).toBe(200);
  expect(page.headers['strict-transport-security']).toBe('max-age=63072000');
  expect(page.headers['x-content-type-options']).toBe('nosniff');
  expect(page.headers['referrer-policy']).toBe('no-referrer');
  expect(page.headers['x-frame-options']).toBe('DENY');
  expect(page.headers['permissions-policy']).toContain('publickey-credentials-get=(self)');
  expect(page.headers['x-powered-by']).toBeUndefined();
  // The policy carries a nonce, nothing inline, and the page hands the nonce to its scripts.
  const policy = String(page.headers['content-security-policy']);
  const nonce = /'nonce-([A-Za-z0-9+/=]+)'/.exec(policy)?.[1];
  expect(nonce).toBeDefined();
  expect(policy).not.toContain('unsafe-inline');
  expect(page.body).toContain(`nonce="${nonce}"`);
  // Another request, another nonce: the policy of one request cannot be reused.
  expect((await raw(3100, 'GET', '/anmeldung')).headers['content-security-policy']).not.toBe(policy);
  // A static file and an answer of the device interface carry the fixed headers as well.
  const script = /src="(\/_next\/static\/[^"]+\.js)"/.exec(page.body)?.[1];
  expect(script).toBeDefined();
  expect((await raw(3100, 'GET', script ?? '/')).headers['x-content-type-options']).toBe('nosniff');
  const device = await raw(3100, 'POST', '/api/heartbeat', DEVICE, HEARTBEAT);
  expect(device.status).toBe(200);
  expect(device.headers['x-content-type-options']).toBe('nosniff');
});

test('schutz_closesTheImageOptimizer', async () => {
  for (const path of ['/_next/image?url=%2Fx&w=64&q=75', '/_next/image/']) {
    let answer = await raw(3100, 'GET', path);
    // The form with the trailing slash may be answered with a redirect of the framework first.
    if (answer.status === 301 || answer.status === 308) answer = await raw(3100, 'GET', String(answer.headers.location));
    expect([answer.status, answer.headers['x-content-type-options']], path).toEqual([404, 'nosniff']);
  }
});

test('schutz_refusesAChangeWithoutOrWithAForeignOrigin', async () => {
  // A page of the console sends its origin on every POST. No Origin is no page of the console.
  const none = await raw(3100, 'POST', '/anmeldung/options', { 'content-type': 'application/json' }, '{}');
  expect([none.status, none.body]).toEqual([403, '']);
  const foreign = await raw(3100, 'POST', '/anmeldung/options', { origin: 'https://boese.example', 'content-type': 'application/json' }, '{}');
  expect(foreign.status).toBe(403);
  const own = await raw(3100, 'POST', '/anmeldung/options', { origin: WITH_RULE, 'content-type': 'application/json' }, '{}');
  expect(own.status).toBe(200);
  // A read passes without an Origin.
  expect((await raw(3100, 'GET', '/anmeldung')).status).toBe(200);
  // The device interface of stage 2B takes a report without an Origin, as the RustDesk client sends it.
  expect((await raw(3100, 'POST', '/api/heartbeat', DEVICE, HEARTBEAT)).status).toBe(200);
  // Under the name of the console the same route is no device interface: it changes something without an Origin.
  expect((await raw(3100, 'POST', '/api/heartbeat', { 'content-type': 'application/json' }, HEARTBEAT)).status).toBe(403);
});
