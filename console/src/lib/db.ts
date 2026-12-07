import { Pool } from 'pg';
import { readEnv, requireAppAddress } from './env';
import { POOL_LIMITS } from './poolLimits';

export function createPool(connectionString: string): Pool {
  // This function is exported, so the address may not have come through readEnv(): checked first.
  requireAppAddress(connectionString);
  const pool = new Pool({ connectionString, ...POOL_LIMITS });
  // A client waiting in the pool reports a broken socket through this event; without a listener
  // Node would end the process with it, after a restart of PostgreSQL for example. One line with
  // the code only: a message can name an address.
  pool.on('error', (error: NodeJS.ErrnoException) => {
    console.error(`database pool: a waiting client broke, code ${error.code}`);
  });
  return pool;
}

// One pool for the whole process, signed in as wartung_app: the role can read and append the ledger, nothing else.
export const pool = createPool(readEnv().appDatabaseUrl);
