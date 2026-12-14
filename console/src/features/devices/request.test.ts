import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Pool } from 'pg';
import type { Zone } from '../../lib/zones';
import { addressTag } from '../../lib/addressTag';
import { AnchorViolationError } from '../ledger/ledger';
import { FileAnchors } from '../ledger/anchors';
import { RateLimited, RateLimits } from './limit';
import { connectionSchema, type ConnectionReport } from './messages';
import {
  AppendFailed, MAX_BODY_BYTES, createDeviceHandler, readLimitedBody, type DeviceDeps, type DeviceEndpoint,
} from './request';

const HOST = 'wartung.example.cloud';
const KEY = 'schluessel-der-anfrageschicht-mit-32-zeichen';
const zoneHosts = new Map<string, Zone>([[HOST, 'kunden'], ['intern.example.cloud', 'intern']]);
// The layer under test never reaches the database or the anchor file: the endpoint is a stub that only remembers.
const noDatabase = { pool: undefined as unknown as Pool, prisma: undefined as unknown as never };
const depsWith = (limits: RateLimits): DeviceDeps => ({
  limits, zoneHosts, addressTagKey: KEY, anchors: new FileAnchors(join(tmpdir(), 'wartungszentrale-request-test', 'ankers.jsonl')), ...noDatabase,
});
const handlerWith = (limits: RateLimits) => createDeviceHandler(depsWith(limits));
const json = { host: HOST, 'content-type': 'application/json' };
// A request as it arrives behind Traefik. The host header is set because a Request of this runtime has none on its own.
const post = (path: string, body: string | null, headers: Record<string, string> = {}) =>
  new Request(`https://${HOST}${path}`, { method: 'POST', headers: { ...json, ...headers }, body });

const seen: { report: ConnectionReport; zone: string; addressTag: string }[] = [];
const collector: DeviceEndpoint<ConnectionReport> = {
  schema: connectionSchema,
  async handle(report, context) {
    seen.push({ report, zone: context.zone, addressTag: context.addressTag });
    return new Response(null, { status: 200 });
  },
};
// Asks for the budget of the appends right before it appends, as the audit endpoints do.
const appending: DeviceEndpoint<ConnectionReport> = {
  schema: connectionSchema,
  async handle(_report, context) {
    await context.admitAppend();
    return new Response(null, { status: 200 });
  },
};
// An endpoint whose append failed with the given failure, as an endpoint throws after a refused insert.
const failingWith = (cause: unknown): DeviceEndpoint<ConnectionReport> => ({
  schema: connectionSchema, async handle() { throw new AppendFailed(cause); },
});

beforeEach(() => {
  // Only the clock is replaced, as in limit.test.ts: retry-after depends on the moment of the call.
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-25T12:00:00.000Z'));
  seen.length = 0;
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('handleDevice', () => {
  it('handleDevice_passesTheMessageTheZoneAndTheAddressTagToTheEndpoint', async () => {
    const message = '{"id":"234567890","uuid":"dQ==","conn_id":853,"session_id":1843028301122343700,"nonce":"0badcafe-0000-4000-8000-00000000000e","action":"new","ip":"203.0.113.10"}';
    const response = await handlerWith(new RateLimits())(post('/api/audit/conn', message, { 'x-real-ip': '203.0.113.10' }), collector);
    expect([response.status, await response.text()]).toEqual([200, '']);
    expect(seen).toEqual([{
      report: {
        id: '234567890', uuid: 'dQ==', conn_id: '853', session_id: '1843028301122343700',
        nonce: '0badcafe-0000-4000-8000-00000000000e', action: 'new', ip: '203.0.113.10',
      },
      zone: 'kunden',
      addressTag: addressTag(KEY, '203.0.113.10'),
    }]);
  });

  it('handleDevice_refusesAHostThatStandsForNoZone', async () => {
    const handle = handlerWith(new RateLimits());
    expect((await handle(post('/api/heartbeat', '{}', { host: 'other.example.cloud' }), collector)).status).toBe(404);
    // Only the host header names the zone. A forwarded host a caller sends along does not.
    const forged = post('/api/heartbeat', '{}', { host: 'other.example.cloud', 'x-forwarded-host': HOST });
    expect((await handle(forged, collector)).status).toBe(404);
    expect(seen).toHaveLength(0);
  });

  it('handleDevice_refusesWhatIsNotAMessage', async () => {
    const handle = handlerWith(new RateLimits());
    const cases: [string, string][] = [
      ['not json', 'body is not JSON'], ['[1]', 'body is not an object'], ['{"id":"1"}', 'missing uuid'],
      ['{"uuid":"u"}', 'missing id'], ['{"id":"","uuid":"u"}', 'missing id'], ['{"id":{},"uuid":{}}', 'missing id'],
    ];
    for (const [body, error] of cases) {
      const response = await handle(post('/api/heartbeat', body), collector);
      expect([response.status, await response.json()]).toEqual([400, { error }]);
    }
    expect(seen).toHaveLength(0);
  });

  it('handleDevice_refusesAnIdAndAUuidOfTheWrongForm', async () => {
    const handle = handlerWith(new RateLimits());
    const cases: [string, string][] = [
      ['{"id":"abc","uuid":"u"}', 'invalid id'], [`{"id":"${'1'.repeat(21)}","uuid":"u"}`, 'invalid id'],
      ['{"id":"1","uuid":"mit Leerzeichen"}', 'invalid uuid'], [`{"id":"1","uuid":"${'u'.repeat(201)}"}`, 'invalid uuid'],
    ];
    for (const [body, error] of cases) {
      const response = await handle(post('/api/heartbeat', body), collector);
      expect([response.status, await response.json()]).toEqual([400, { error }]);
    }
    expect(seen).toHaveLength(0);
  });

  it('handleDevice_refusesWhatFailsTheSchemaWithoutTouchingTheDeviceBudget', async () => {
    const handle = handlerWith(new RateLimits({ device: { points: 1, duration: 60 } }));
    // A report that fails the schema is refused before the limiter of the device.
    const broken = `{"id":"1","uuid":"u","conn_id":"${'x'.repeat(33)}"}`;
    expect((await handle(post('/api/heartbeat', broken), collector)).status).toBe(400);
    expect((await handle(post('/api/heartbeat', '{"id":"1","uuid":"u"}'), collector)).status).toBe(200);
    // The valid message is the one that used up the budget of the device.
    expect((await handle(post('/api/heartbeat', '{"id":"1","uuid":"u"}'), collector)).status).toBe(429);
  });

  it('handleDevice_refusesFieldsOfTheWrongType', async () => {
    const response = await handlerWith(new RateLimits())(post('/api/audit/conn', '{"id":"1","uuid":"u","ip":{"street":"x"}}'), collector);
    expect([response.status, await response.json()]).toEqual([400, { error: 'invalid message' }]);
  });

  it('handleDevice_refusesABodyOverTheLimit', async () => {
    const big = await handlerWith(new RateLimits())(post('/api/heartbeat', `{"id":"${'a'.repeat(MAX_BODY_BYTES)}","uuid":"u"}`), collector);
    expect([big.status, await big.json()]).toEqual([413, { error: 'body too large' }]);
    expect(await readLimitedBody(post('/api/sysinfo', 'a'.repeat(10), { 'content-length': '70000' }))).toBeNull();
  });

  it('handleDevice_stopsAStreamAtTheLimit', async () => {
    const streamOf = (length: number) =>
      new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('a'.repeat(length)));
          controller.close();
        },
      });
    const streamReq = (body: ReadableStream<Uint8Array>) =>
      new Request(`https://${HOST}/api/sysinfo`, { method: 'POST', headers: json, body, duplex: 'half' } as RequestInit);
    expect(await readLimitedBody(streamReq(streamOf(MAX_BODY_BYTES)))).toHaveLength(MAX_BODY_BYTES);
    expect(await readLimitedBody(streamReq(streamOf(MAX_BODY_BYTES + 1)))).toBeNull();
    const chunks = new ReadableStream<Uint8Array>({
      start(controller) {
        for (let index = 0; index < 3; index += 1) controller.enqueue(new TextEncoder().encode('a'.repeat(40_000)));
        controller.close();
      },
    });
    // No content-length here: the size shows only while reading.
    expect((await handlerWith(new RateLimits())(streamReq(chunks), collector)).status).toBe(413);
  });

  it('handleDevice_readsNoBodyForAnAddressOutOfPoints', async () => {
    // The limit per address comes before the body is read. The stream has no high water mark: nothing is pulled until a
    // read asks for it, so the count says whether the layer read the body.
    const handle = handlerWith(new RateLimits({ address: { points: 1, duration: 60 } }));
    const header = { 'x-real-ip': '203.0.113.10' };
    expect((await handle(post('/api/heartbeat', '{"id":"1","uuid":"u"}', header), collector)).status).toBe(200);
    let pulls = 0;
    const body = new ReadableStream<Uint8Array>({ pull(controller) { pulls += 1; controller.close(); } }, { highWaterMark: 0 });
    const request = new Request(`https://${HOST}/api/heartbeat`, { method: 'POST', headers: { ...json, ...header }, body, duplex: 'half' } as RequestInit);
    const refused = await handle(request, collector);
    expect([refused.status, refused.headers.get('retry-after'), pulls]).toEqual([429, '60', 0]);
  });

  it('handleDevice_refusesOtherContentTypes', async () => {
    const handle = handlerWith(new RateLimits());
    expect((await handle(post('/api/heartbeat', '{}', { 'content-type': 'text/plain' }), collector)).status).toBe(415);
    // Without a content type a browser sends text/plain, and so does a Request with a text body.
    const bare = new Request(`https://${HOST}/api/heartbeat`, { method: 'POST', headers: { host: HOST }, body: '{}' });
    expect((await handle(bare, collector)).status).toBe(415);
  });

  it('handleDevice_limitsAnAddressAndCountsEverything', async () => {
    const handle = handlerWith(new RateLimits({ address: { points: 2, duration: 60 } }));
    const header = { 'x-real-ip': '203.0.113.10' };
    expect((await handle(post('/api/heartbeat', '{"id":"1","uuid":"u"}', header), collector)).status).toBe(200);
    // A request that is refused right away has used a point of the address all the same.
    expect((await handle(post('/api/heartbeat', 'not json', header), collector)).status).toBe(400);
    const refused = await handle(post('/api/heartbeat', '{"id":"3","uuid":"u"}', header), collector);
    // The clock stands still: 60 seconds remain to the second.
    expect([refused.status, refused.headers.get('retry-after'), await refused.json()]).toEqual([429, '60', { error: 'rate limited' }]);
    // Another address is not affected, and the refused message never reached the endpoint.
    expect((await handle(post('/api/heartbeat', '{"id":"3","uuid":"u"}', { 'x-real-ip': '198.51.100.7' }), collector)).status).toBe(200);
    expect(seen.map((entry) => entry.report.id)).toEqual(['1', '3']);
  });

  it('handleDevice_countsAnAddressInTwoSpellingsOnce', async () => {
    // One address in two spellings is one address: one budget, and one tag for an address a report names as well.
    const tags: string[] = [];
    const tagging: DeviceEndpoint<ConnectionReport> = {
      schema: connectionSchema, async handle(_report, { tagOf }) { tags.push(tagOf('2001:0DB8::1'), tagOf('2001:db8::1')); return new Response(); },
    };
    const handle = handlerWith(new RateLimits({ address: { points: 1, duration: 60 } }));
    const first = await handle(post('/api/audit/conn', '{"id":"1","uuid":"u"}', { 'x-real-ip': '2001:0DB8:0000:0000:0000:0000:0000:0001' }), tagging);
    expect([first.status, tags]).toEqual([200, [addressTag(KEY, '2001:db8::1'), addressTag(KEY, '2001:db8::1')]]);
    const refused = await handle(post('/api/audit/conn', '{"id":"2","uuid":"u"}', { 'x-real-ip': '2001:db8::1' }), tagging);
    expect([refused.status, refused.headers.get('retry-after')]).toEqual([429, '60']);
  });

  it('handleDevice_limitsADeviceByZoneIdAndUuid', async () => {
    const handle = handlerWith(new RateLimits({ device: { points: 1, duration: 60 } }));
    expect((await handle(post('/api/heartbeat', '{"id":"1","uuid":"u"}'), collector)).status).toBe(200);
    expect((await handle(post('/api/heartbeat', '{"id":"1","uuid":"u"}'), collector)).status).toBe(429);
    // The same ID with another UUID is another device, and the same device in another zone as well.
    expect((await handle(post('/api/heartbeat', '{"id":"1","uuid":"v"}'), collector)).status).toBe(200);
    expect((await handle(post('/api/heartbeat', '{"id":"1","uuid":"u"}', { host: 'intern.example.cloud' }), collector)).status).toBe(200);
  });

  it('handleDevice_refusesAnAppendOverTheBudgetOfTheProcess', async () => {
    // The endpoint alone knows whether it appends, so it asks for the budget right before it does.
    const handle = handlerWith(new RateLimits({ ledger: { points: 1, duration: 60 } }));
    expect((await handle(post('/api/audit/conn', '{"id":"1","uuid":"u"}'), appending)).status).toBe(200);
    const refused = await handle(post('/api/audit/conn', '{"id":"2","uuid":"u"}'), appending);
    expect([refused.status, refused.headers.get('retry-after')]).toEqual([429, '60']);
  });

  it('handleDevice_refusesAnAppendOverTheBudgetOfTheDevice', async () => {
    // Who knows ID and UUID of one assigned device must not use up the budget of the process alone.
    const handle = handlerWith(new RateLimits({ deviceLedger: { points: 1, duration: 60 } }));
    expect((await handle(post('/api/audit/conn', '{"id":"1","uuid":"u"}'), appending)).status).toBe(200);
    const refused = await handle(post('/api/audit/conn', '{"id":"1","uuid":"u"}'), appending);
    expect([refused.status, refused.headers.get('retry-after')]).toEqual([429, '60']);
    // Another device appends as before: the budget is per device.
    expect((await handle(post('/api/audit/conn', '{"id":"2","uuid":"u"}'), appending)).status).toBe(200);
  });

  it('handleDevice_answers503WithRetryAfterWhenTheAppendFails', async () => {
    // What a failed append looks like after the endpoint: every failure, wrapped by it. afterEach restores the spy.
    const noSpace = Object.assign(new Error('could not write to file "base/16384/24576.3": No space left on device'), { code: '53100' });
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const response = await handlerWith(new RateLimits())(post('/api/audit/conn', '{"id":"1","uuid":"u"}'), failingWith(noSpace));
    expect([response.status, response.headers.get('retry-after'), await response.json()]).toEqual([503, '10', { error: 'ledger unavailable' }]);
    expect(log).toHaveBeenCalledWith('ledger append failed: Error (53100)');
    expect(log.mock.calls.flat().join(' ')).not.toContain('No space left');
  });

  it('handleDevice_handlesUnwrappedLedgerErrorsAndWrappedRateLimits', async () => {
    const unwrapped: DeviceEndpoint<ConnectionReport> = {
      schema: connectionSchema,
      async handle() { throw new AnchorViolationError('behind', 3n, 1n); },
    };
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const alarmResponse = await handlerWith(new RateLimits())(post('/api/audit/conn', '{"id":"1","uuid":"u"}'), unwrapped);
    expect([alarmResponse.status, alarmResponse.headers.get('retry-after'), await alarmResponse.json()])
      .toEqual([503, '10', { error: 'ledger unavailable' }]);
    expect(log).toHaveBeenCalledWith('alarm LEDGER_ANCHOR_VIOLATION: comparison behind, anchor 3, head 1');
    const wrappedLimit = await handlerWith(new RateLimits())(
      post('/api/audit/conn', '{"id":"1","uuid":"u"}'),
      failingWith(new RateLimited(60)),
    );
    expect([wrappedLimit.status, wrappedLimit.headers.get('retry-after'), await wrappedLimit.json()])
      .toEqual([429, '60', { error: 'rate limited' }]);
  });

  it('handleDevice_namesALockTimeoutToTheOperator', async () => {
    // What lock_timeout raises around the lock of the appends (stage 2A). The operator reads the cause next to the
    // code; the message of the database stays out, as always.
    const timingOut = Object.assign(new Error('canceling statement due to lock timeout'), { code: '55P03' });
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const response = await handlerWith(new RateLimits())(post('/api/audit/conn', '{"id":"1","uuid":"u"}'), failingWith(timingOut));
    expect([response.status, response.headers.get('retry-after')]).toEqual([503, '10']);
    expect(log).toHaveBeenCalledWith('ledger append failed: Error (55P03), lock wait timed out, another process holds the lock this step needs');
    expect(log.mock.calls.flat().join(' ')).not.toContain('canceling statement');
  });

  it('handleDevice_answers500WithoutADetailWhenTheEndpointFails', async () => {
    const failing: DeviceEndpoint<ConnectionReport> = {
      schema: connectionSchema,
      async handle() { throw Object.assign(new Error('invalid input syntax for type uuid: "PC-KUNDE-01"'), { code: '22P02' }); },
    };
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const response = await handlerWith(new RateLimits())(post('/api/audit/conn', '{"id":"1","uuid":"u"}'), failing);
    expect([response.status, await response.json()]).toEqual([500, { error: 'internal error' }]);
    // The operator gets name and code. The message stays out, because a database error can quote what a device sent.
    expect(log).toHaveBeenCalledWith('device endpoint failed: Error (22P02)');
    expect(log.mock.calls.flat().join(' ')).not.toContain('PC-KUNDE-01');
  });
});
