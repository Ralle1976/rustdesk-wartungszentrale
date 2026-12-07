import { describe, expect, it } from 'vitest';
import {
  GroupMappingError,
  extractClaimGroups,
  parseGroupRoleMap,
  resolveRoleFromClaims,
  type GroupRoleMap,
} from './groupMapping';

describe('SSO domain/AD group mapping', () => {
  it('parses JSON and key=value mappings across Entra ID, ADFS and Keycloak formats', () => {
    const jsonMap = parseGroupRoleMap(
      JSON.stringify({
        'CN=Wartung-Admins,OU=Security,DC=corp,DC=example': 'admin',
        '11111111-2222-3333-4444-555555555555': 'technician',
        'wartung-audit': 'auditor',
      }),
    );
    expect(jsonMap.get('cn=wartung-admins,ou=security,dc=corp,dc=example')).toBe('admin');
    expect(jsonMap.get('11111111-2222-3333-4444-555555555555')).toBe('technician');
    expect(jsonMap.get('wartung-audit')).toBe('auditor');

    const csvMap = parseGroupRoleMap('AD-Admins=admin, AD-Tech=technician, AD-Audit=auditor');
    expect(csvMap.get('ad-admins')).toBe('admin');
    expect(csvMap.get('ad-tech')).toBe('technician');
    expect(csvMap.get('ad-audit')).toBe('auditor');
  });

  it('blocks owner escalation in config parsing and at resolution time', () => {
    expect(() => parseGroupRoleMap('{"Domain-Admins":"owner"}')).toThrow(GroupMappingError);
    expect(() => parseGroupRoleMap('Domain-Admins=OWNER')).toThrow(GroupMappingError);
    expect(() => parseGroupRoleMap('Domain-Admins=superadmin')).toThrow(GroupMappingError);
    expect(() => parseGroupRoleMap('')).toThrow(GroupMappingError);

    // Defense-in-depth: even a bypassed Map containing 'owner' is never granted.
    const forged = new Map<string, unknown>([['domain-admins', 'owner']]) as GroupRoleMap;
    expect(resolveRoleFromClaims({ groups: ['Domain-Admins'] }, forged)).toBeNull();
  });

  it('fails closed when claims have no matching or empty groups', () => {
    const map = parseGroupRoleMap('Wartung-Admins=admin,Wartung-Audit=auditor');
    expect(resolveRoleFromClaims({}, map)).toBeNull();
    expect(resolveRoleFromClaims({ groups: [] }, map)).toBeNull();
    expect(resolveRoleFromClaims({ groups: ['Unbekannte-Gruppe', 'Marketing'] }, map)).toBeNull();
  });

  it('resolves deterministic highest non-owner role and handles single-string ADFS claims', () => {
    const map = parseGroupRoleMap('Wartung-Admins=admin,Wartung-Tech=technician,Wartung-Audit=auditor');

    const multi = resolveRoleFromClaims(
      { groups: ['Wartung-Audit', 'Wartung-Tech'], roles: ['Wartung-Admins'] },
      map,
    );
    expect(multi).toEqual({
      role: 'admin',
      matchedGroups: ['Wartung-Audit', 'Wartung-Tech', 'Wartung-Admins'],
    });

    // ADFS sometimes emits a single string instead of an array when a user has one group.
    const single = resolveRoleFromClaims({ groups: 'Wartung-Audit' }, map);
    expect(single).toEqual({ role: 'auditor', matchedGroups: ['Wartung-Audit'] });

    expect(extractClaimGroups({ groups: ['A', 'A', ''], roles: 'B' })).toEqual(['A', 'B']);
  });
});
