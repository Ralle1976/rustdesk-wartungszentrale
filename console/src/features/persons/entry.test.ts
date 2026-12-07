import { describe, expect, it } from 'vitest';
import { cleanName } from './admin';
import { actorOf, brief, carrierOf, commandLine, toRecord } from './entry';

describe('persons entry and name rules', () => {
  it('carrier_mapsCliAndSignedInPersonAndNeverUsesUndefined', () => {
    const cliCarrier = commandLine('root');
    expect(cliCarrier).toEqual({ byId: null, by: null, byRole: null, osUser: 'root', verifiedAt: null });
    expect(actorOf(cliCarrier)).toEqual({
      by: null, by_id: null, by_role: null, os_user: 'root', verified_at: null,
    });

    const verifiedAt = new Date('2026-11-26T10:00:00.000Z');
    const signedInCarrier = carrierOf({ personId: 'p1', name: 'Ralle', role: 'owner', verifiedAt });
    expect(actorOf(signedInCarrier)).toEqual({
      by: 'Ralle', by_id: 'p1', by_role: 'owner', os_user: null, verified_at: '2026-11-26T10:00:00.000Z',
    });
    expect(brief({ id: 'p1', name: 'Ralle', role: 'owner' })).toEqual({ id: 'p1', name: 'Ralle', role: 'owner' });
    expect(toRecord({ id: 'p1', name: 'Ralle', role: 'owner', state: 'active' })).toEqual({
      id: 'p1', name: 'Ralle', role: 'owner', state: 'active',
    });
  });

  it('cleanName_trimsAndRefusesEmptyTooLongOrControlCharacters', () => {
    expect(cleanName('  Ralle  ')).toBe('Ralle');
    expect(cleanName('ä'.repeat(100))).toHaveLength(100);
    for (const bad of ['', '   ', 'a'.repeat(101), 'Max\nMustermann', 'Max\u0000']) {
      expect(() => cleanName(bad)).toThrow('Der Name muss 1 bis 100 Zeichen haben');
    }
  });
});
