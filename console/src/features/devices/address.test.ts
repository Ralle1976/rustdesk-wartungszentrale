import { describe, expect, it } from 'vitest';
import type { Zone } from '../../lib/zones';
import { clientAddress, zoneFor } from './request';

const HOST = 'wartung.example.cloud';
const zoneHosts = new Map<string, Zone>([[HOST, 'kunden'], ['intern.example.cloud', 'intern']]);
const json = { host: HOST, 'content-type': 'application/json' };
// A request as it arrives behind Traefik. The host header is set because a Request of this runtime has none on its own.
const post = (path: string, body: string | null, headers: Record<string, string> = {}) =>
  new Request(`https://${HOST}${path}`, { method: 'POST', headers: { ...json, ...headers }, body });

describe('zoneFor and clientAddress', () => {
  it('zoneFor_readsTheHostName', () => {
    expect(zoneFor(zoneHosts, 'wartung.example.cloud')).toBe('kunden');
    expect(zoneFor(zoneHosts, 'Wartung.Example.Cloud:3000')).toBe('kunden');
    expect(zoneFor(zoneHosts, 'other.example.cloud')).toBeNull();
    expect(zoneFor(zoneHosts, null)).toBeNull();
  });

  it('clientAddress_readsWhatTraefikSets', () => {
    expect(clientAddress(post('/api/heartbeat', '{}', { 'x-real-ip': '203.0.113.10' }))).toBe('203.0.113.10');
    expect(clientAddress(post('/api/heartbeat', '{}', { 'x-forwarded-for': '198.51.100.7, 192.0.2.1' }))).toBe('198.51.100.7');
    expect(clientAddress(post('/api/heartbeat', '{}', { 'x-real-ip': '', 'x-forwarded-for': '198.51.100.7, 192.0.2.1' }))).toBe('198.51.100.7');
    expect(clientAddress(post('/api/heartbeat', '{}'))).toBe('unknown');
  });

  it('clientAddress_givesAnAddressInOneSpelling', () => {
    // The same address in another spelling is one key for the limits and one tag.
    expect(clientAddress(post('/api/heartbeat', '{}', { 'x-real-ip': '2001:0DB8:0000:0000:0000:0000:0000:0001' })))
      .toBe('2001:db8::1');
    expect(clientAddress(post('/api/heartbeat', '{}', { 'x-real-ip': '::ffff:203.0.113.10' }))).toBe('203.0.113.10');
  });

  it('clientAddress_takesWhatIsNoAddressAsUnknown', () => {
    // Defence in depth, should Traefik ever pass a forged header on: only the form of an IPv4 or IPv6 address
    // counts, at most 64 characters. Anything else is one address for the limits and for the tag: unknown.
    expect(clientAddress(post('/api/heartbeat', '{}', { 'x-real-ip': '2001:db8::1' }))).toBe('2001:db8::1');
    for (const header of [
      '203.0.113.999', '01.2.3.4', 'unknown', '203.0.113.10 192.0.2.1', '203.0.113.10:443', '[2001:db8::1]',
      '2001:db8::1'.padEnd(65, '1'),
    ]) {
      expect(clientAddress(post('/api/heartbeat', '{}', { 'x-real-ip': header })), header).toBe('unknown');
    }
    // The first element of x-forwarded-for is judged the same way.
    expect(clientAddress(post('/api/heartbeat', '{}', { 'x-forwarded-for': 'slow-loris, 192.0.2.1' }))).toBe('unknown');
  });
});
