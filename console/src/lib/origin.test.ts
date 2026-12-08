import { describe, expect, it } from 'vitest';
import { readConsole } from './origin';

const HTTPS = 'https://wartung.example.cloud';

describe('readConsole', () => {
  it('readConsole_readsTheOriginAndTakesTheHostNameAsRelyingParty', () => {
    expect(readConsole({ CONSOLE_ORIGIN: HTTPS })).toEqual({
      origin: HTTPS,
      rpId: 'wartung.example.cloud',
      rpName: 'Wartungszentrale',
      requireHardwareKey: true,
      allowWebRecovery: false,
    });
    expect(readConsole({ CONSOLE_ORIGIN: 'http://localhost:3100' })).toMatchObject({ origin: 'http://localhost:3100', rpId: 'localhost' });
  });

  it('readConsole_refusesAMissingVariable', () => {
    expect(() => readConsole({})).toThrow('Missing environment variable CONSOLE_ORIGIN');
    expect(() => readConsole({ CONSOLE_ORIGIN: 'kein Ursprung' })).toThrow('CONSOLE_ORIGIN must be an origin');
  });

  it('readConsole_refusesHttpForAnyOtherHost', () => {
    expect(() => readConsole({ CONSOLE_ORIGIN: 'http://wartung.example.cloud' })).toThrow('https, or http for localhost only');
  });

  it('readConsole_refusesAPathAQueryOrAUser', () => {
    for (const origin of ['https://wartung.example.cloud/', 'https://wartung.example.cloud/anmeldung', 'https://a:b@wartung.example.cloud', 'https://wartung.example.cloud?x=1']) {
      expect(() => readConsole({ CONSOLE_ORIGIN: origin })).toThrow('must be an origin, for example');
    }
  });

  it('readConsole_switchesTheHardwareKeyOffOnlyWithZero', () => {
    expect(readConsole({ CONSOLE_ORIGIN: HTTPS, REQUIRE_HARDWARE_KEY: '0' }).requireHardwareKey).toBe(false);
    expect(readConsole({ CONSOLE_ORIGIN: HTTPS, REQUIRE_HARDWARE_KEY: '1' }).requireHardwareKey).toBe(true);
    expect(() => readConsole({ CONSOLE_ORIGIN: HTTPS, REQUIRE_HARDWARE_KEY: 'false' })).toThrow('REQUIRE_HARDWARE_KEY must be 0 or 1');
  });

  it('readConsole_switchesWebRecoveryOnOnlyWithOne', () => {
    expect(readConsole({ CONSOLE_ORIGIN: HTTPS }).allowWebRecovery).toBe(false);
    expect(readConsole({ CONSOLE_ORIGIN: HTTPS, ALLOW_WEB_RECOVERY: '0' }).allowWebRecovery).toBe(false);
    expect(readConsole({ CONSOLE_ORIGIN: HTTPS, ALLOW_WEB_RECOVERY: '1' }).allowWebRecovery).toBe(true);
    expect(() => readConsole({ CONSOLE_ORIGIN: HTTPS, ALLOW_WEB_RECOVERY: 'true' })).toThrow('ALLOW_WEB_RECOVERY must be 0 or 1');
  });
});
