import { describe, expect, it } from 'vitest';
import { readEnv } from './env';

function messageOf(run: () => unknown): string {
  try {
    run();
  } catch (error) {
    return (error as Error).message;
  }
  return '';
}

describe('readEnv', () => {
  it('readEnv_returnsTheApplicationAddress', () => {
    const url = 'postgresql://wartung_app@127.0.0.1:54329/wartung_test';
    expect(readEnv({ APP_DATABASE_URL: url })).toEqual({ appDatabaseUrl: url });
  });

  it('readEnv_refusesAMissingVariable', () => {
    expect(messageOf(() => readEnv({}))).toBe('Missing environment variable APP_DATABASE_URL');
  });

  it('readEnv_refusesAnAddressOfAnotherRole', () => {
    // The exact message proves that the password of the address is not echoed.
    const url = `postgresql://wartung_owner:${'value-that-must-not-appear'}@127.0.0.1:54329/wartung_test`;
    expect(messageOf(() => readEnv({ APP_DATABASE_URL: url }))).toBe('APP_DATABASE_URL must sign in as wartung_app');
    expect(messageOf(() => readEnv({ APP_DATABASE_URL: 'not a url' }))).toBe('APP_DATABASE_URL must sign in as wartung_app');
  });

  it('readEnv_refusesAUserParameter', () => {
    // The parameter names the role that signs in, whatever stands before the @.
    const url = 'postgresql://wartung_app@127.0.0.1:54329/wartung_test?user=wartung_owner';
    expect(messageOf(() => readEnv({ APP_DATABASE_URL: url }))).toBe('APP_DATABASE_URL must sign in as wartung_app');
  });
});
