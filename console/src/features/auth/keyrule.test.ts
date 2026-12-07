import { describe, expect, it } from 'vitest';
import { ROLES, ROLE_NAMES, STATE_NAMES, isBoundKey, keyVerdict, mayChange, needsHardwareKey } from './keyrule';

const BOUND = { credentialDeviceType: 'singleDevice', credentialBackedUp: false } as const;

describe('key rule', () => {
  it('isBoundKey_acceptsOnlyASingleDeviceKeyThatIsNotBackedUp', () => {
    expect(isBoundKey(BOUND)).toBe(true);
    // BE set (multiDevice), BS set, or both: a key that may synchronise.
    expect(isBoundKey({ credentialDeviceType: 'multiDevice', credentialBackedUp: false })).toBe(false);
    expect(isBoundKey({ credentialDeviceType: 'singleDevice', credentialBackedUp: true })).toBe(false);
    expect(isBoundKey({ credentialDeviceType: 'multiDevice', credentialBackedUp: true })).toBe(false);
  });

  it('keyVerdict_needsAHardwareKeyForOwnerAndAdminOnly', () => {
    expect(keyVerdict('owner', true, true)).toBe('ok');
    expect(keyVerdict('admin', true, true)).toBe('ok');
    for (const role of ['technician', 'observer']) expect(keyVerdict(role, false, true)).toBe('ok');
    expect(keyVerdict('owner', false, true)).toBe('refused');
    expect(keyVerdict('admin', false, true)).toBe('refused');
  });

  it('keyVerdict_allowsAnExceptionOnlyWhileTheSwitchIsOff', () => {
    expect(keyVerdict('owner', false, false)).toBe('exception');
    expect(keyVerdict('admin', false, false)).toBe('exception');
    expect(keyVerdict('owner', true, false)).toBe('ok');
    expect(keyVerdict('technician', false, false)).toBe('ok');
  });

  it('mayChange_isForOwnerAndAdmin', () => {
    expect(mayChange('owner')).toBe(true);
    expect(mayChange('admin')).toBe(true);
    expect(mayChange('technician')).toBe(false);
    expect(mayChange('observer')).toBe(false);
    expect(needsHardwareKey('owner')).toBe(true);
    expect(needsHardwareKey('technician')).toBe(false);
  });

  it('roleAndStateNames_nameEveryValue', () => {
    expect(ROLES).toEqual(['owner', 'admin', 'technician', 'observer']);
    for (const role of ROLES) expect(ROLE_NAMES[role]).not.toBe(undefined);
    for (const state of ['invited', 'active', 'disabled'] as const) expect(STATE_NAMES[state]).not.toBe(undefined);
  });
});
