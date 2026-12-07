import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PoolConfig } from 'pg';

// The address of the application role, without a password: nothing here connects anywhere.
const ADDRESS = 'postgresql://wartung_app@127.0.0.1:54329/wartung_test';

// How many pools were made in this file. Every pool is a real one: the subclass only counts.
const made = vi.hoisted(() => ({ pools: 0 }));
vi.mock('pg', async (importOriginal) => {
  const actual = await importOriginal<typeof import('pg')>();
  return {
    ...actual,
    Pool: class extends actual.Pool {
      constructor(options?: PoolConfig) {
        super(options);
        made.pools += 1;
      }
    },
  };
});

// db.ts builds the pool of the process when it is loaded, so it is loaded only now.
vi.stubEnv('APP_DATABASE_URL', ADDRESS);
const { createPool } = await import('./db');

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('createPool', () => {
  it('createPool_setsTheLimitsOfThePool', async () => {
    const pool = createPool(ADDRESS);
    await pool.end();
    // A pool of ten connections that gives up connecting after ten seconds, and sessions whose
    // statement or open transaction lasts longer than thirty seconds are ended by the server.
    expect(pool.options).toMatchObject({
      application_name: 'wartungszentrale',
      connectionTimeoutMillis: 10_000,
      idle_in_transaction_session_timeout: 30_000,
      statement_timeout: 30_000,
      max: 10,
    });
  });

  it('createPool_keepsTheProcessWhenAnIdleClientBreaks', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const pool = createPool(ADDRESS);
    try {
      expect(pool.listenerCount('error')).toBe(1);
      // Without a listener Node would end the process with this error, after a restart of PostgreSQL for example.
      const broken = Object.assign(new Error('a message that may name an address'), { code: 'ECONNRESET' });
      expect(() => pool.emit('error', broken)).not.toThrow();
      // One line, and it names the code only.
      expect(log).toHaveBeenCalledTimes(1);
      expect(log.mock.calls[0]).toHaveLength(1);
      expect(String(log.mock.calls[0][0])).toMatch(/\bECONNRESET\b/);
      expect(String(log.mock.calls[0][0])).not.toContain('a message');
    } finally {
      await pool.end();
    }
  });

  it('createPool_refusesAnAddressThatIsNotTheApplications', async () => {
    made.pools = 0;
    // The owner's address, and the application's with a parameter that names another role. Both get
    // the message of readEnv(), before a pool is made.
    for (const address of ['postgresql://wartung_owner@127.0.0.1:54329/wartung_test', `${ADDRESS}?user=wartung_owner`]) {
      expect(() => createPool(address)).toThrow(/^APP_DATABASE_URL must sign in as wartung_app$/);
    }
    expect(made.pools).toBe(0);
    // The count is live: the application's address makes the pool.
    const pool = createPool(ADDRESS);
    await pool.end();
    expect(made.pools).toBe(1);
  });
});
