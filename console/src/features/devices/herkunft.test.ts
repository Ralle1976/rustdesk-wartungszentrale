import { describe, expect, it } from 'vitest';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Pool } from 'pg';
import type { Zone } from '../../lib/zones';
import { addressTag } from '../../lib/addressTag';
import { FileAnchors } from '../ledger/anchors';
import { RateLimits } from './limit';
import { connectionSchema, type ConnectionReport } from './messages';
import { createDeviceHandler, originResponse, type DeviceDeps, type DeviceEndpoint } from './request';

const HOST = 'wartung.example.cloud';
const KEY = 'schluessel-der-anfrageschicht-mit-32-zeichen';
const zoneHosts = new Map<string, Zone>([[HOST, 'kunden']]);
const depsWith = (limits: RateLimits): DeviceDeps => ({
  limits,
  zoneHosts,
  addressTagKey: KEY,
  anchors: new FileAnchors(join(tmpdir(), 'wartungszentrale-herkunft-test-ankers.jsonl')),
  pool: undefined as unknown as Pool,
  prisma: undefined as unknown as never,
});
const collector: DeviceEndpoint<ConnectionReport> = {
  schema: connectionSchema,
  async handle() {
    return new Response(null, { status: 200 });
  },
};

describe('originResponse', () => {
  const get = (headers: Record<string, string>) => new Request(`https://${HOST}/api/herkunft`, { headers });
  const fromHere = { host: HOST, 'x-real-ip': '203.0.113.10' };

  it('originResponse_namesZoneAddressAndTagAndIgnoresForgedHeaders', async () => {
    const response = await originResponse(get(fromHere), depsWith(new RateLimits()));
    expect([response.status, await response.json()]).toEqual([
      200, { zone: 'kunden', address: '203.0.113.10', address_tag: addressTag(KEY, '203.0.113.10') },
    ]);
    // The zone comes from the host alone: a forwarded host a caller sends along changes nothing.
    const forged = await originResponse(get({ ...fromHere, 'x-forwarded-host': 'intern.example.cloud' }), depsWith(new RateLimits()));
    expect((await forged.json()).zone).toBe('kunden');
  });

  it('originResponse_refusesAHostThatStandsForNoZone', async () => {
    // The zone check of the device endpoints: the diagnostic route answers only for a host that stands for a zone.
    const response = await originResponse(get({ host: 'other.example.cloud', 'x-real-ip': '203.0.113.10' }), depsWith(new RateLimits()));
    expect([response.status, await response.json()]).toEqual([404, { error: 'unknown zone' }]);
  });

  it('originResponse_sharesTheLimitPerAddressWithTheDeviceEndpoints', async () => {
    // One budget for both: the diagnostic route is no way around the limit of an address.
    const limits = new RateLimits({ address: { points: 2, duration: 60 } });
    expect((await originResponse(get(fromHere), depsWith(limits))).status).toBe(200);
    const heartbeat = new Request(`https://${HOST}/api/heartbeat`, {
      method: 'POST',
      headers: { ...fromHere, 'content-type': 'application/json' },
      body: '{"id":"1","uuid":"u"}',
    });
    expect((await createDeviceHandler(depsWith(limits))(heartbeat, collector)).status).toBe(200);
    const refused = await originResponse(get(fromHere), depsWith(limits));
    expect([refused.status, refused.headers.get('retry-after'), await refused.json()]).toEqual([429, '60', { error: 'rate limited' }]);
  });
});
