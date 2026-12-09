import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestDb, testPool, type TestDb } from './testdb';

// The cluster is stopped right after the pools of a test file ended. On Linux that stop ends every
// open session, and a session that is still open tells its client so while the pool is closing.
describe('test pool', () => {
  let db!: TestDb;

  beforeAll(async () => {
    db = await startTestDb();
  });

  afterAll(async () => {
    await db?.stop();
  });

  it('testPool_takesTheEndOfASessionFromAClientItIsStillClosing', async () => {
    const pool = testPool(db.appUrl, 1);
    const client = await pool.connect();
    client.release();
    const closed = pool.end();
    // The message of a session the server ends (SQLSTATE 57P01).
    const end = Object.assign(new Error('terminating connection due to administrator command'), { code: '57P01' });
    expect(() => client.emit('error', end)).not.toThrow();
    await closed;
    expect(pool.totalCount).toBe(0);
  });

  it('testPool_reportsTheEndOfASessionOutsideItsOwnEnd', async () => {
    const pool = testPool(db.appUrl, 1);
    const client = await pool.connect();
    client.release();
    expect(() => client.emit('error', new Error('the session ended'))).toThrow('the session ended');
    await pool.end();
  });
});
