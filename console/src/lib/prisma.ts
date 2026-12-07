import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client';
import { readEnv } from './env';
import { POOL_LIMITS } from './poolLimits';

// One client for the whole process, signed in as wartung_app like the pool in db.ts, and with the same limits: a
// query that hangs gives its connection back. It reaches the two models; the ledger is not a model and stays with
// the pool.
export const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: readEnv().appDatabaseUrl, ...POOL_LIMITS }) });
