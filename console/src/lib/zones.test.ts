import { describe, expect, it } from 'vitest';
import { readZoneHosts } from './zones';

function messageOf(source: Partial<NodeJS.ProcessEnv>): string {
  try {
    readZoneHosts(source);
  } catch (error) {
    return (error as Error).message;
  }
  return '';
}

describe('readZoneHosts', () => {
  it('readZoneHosts_mapsEachHostNameToAZone', () => {
    const zones = readZoneHosts({
      DEVICE_ZONES: 'wartung-dev-kunden.example.cloud=kunden, Wartung-Dev-Intern.Example.Cloud=intern',
    });
    expect([...zones]).toEqual([['wartung-dev-kunden.example.cloud', 'kunden'], ['wartung-dev-intern.example.cloud', 'intern']]);
  });

  it('readZoneHosts_refusesAMissingVariable', () => {
    expect(messageOf({})).toBe('Missing environment variable DEVICE_ZONES');
    expect(messageOf({ DEVICE_ZONES: '' })).toBe('Missing environment variable DEVICE_ZONES');
  });

  it('readZoneHosts_refusesAnythingElse', () => {
    for (const value of [
      'wartung.example.cloud', 'wartung.example.cloud=dmz', 'wartung.example.cloud=kunden=x', 'a=kunden,',
      // The same host twice, through another case as well: the second would silently overwrite the zone of the first.
      'wartung.example.cloud=kunden,wartung.example.cloud=intern', 'Wartung.Example.Cloud=kunden,wartung.example.cloud=intern',
      // Not a host name: a scheme, a port, a path or a leading dot would be a key that no request carries.
      'https://wartung.example.cloud=kunden', 'wartung.example.cloud:443=kunden', 'wartung.example.cloud/=kunden',
      '.example.cloud=kunden', '-a.example.cloud=kunden',
    ]) {
      expect(messageOf({ DEVICE_ZONES: value })).toBe('DEVICE_ZONES must list host=zone with zone kunden or intern');
    }
  });
});
