import type { Pool } from 'pg';
import { fileAnchors } from '../ledger/anchors';
import type { AnchorSource } from '../ledger/ledger';
import { readEnv } from '../../lib/env';
import { readConsole, type ConsoleConfig } from '../../lib/origin';
import { Challenges } from './challenges';
import { LoginLimits } from './limits';
import type { PrismaClient } from '../../generated/prisma/client';

// What belongs to the whole process. One set, whoever asks: a second set would be a second store of challenges and a second budget.
export type Context = {
  pool: Pool;
  prisma: PrismaClient;
  anchors: AnchorSource;
  console: ConsoleConfig;
  challenges: Challenges;
  limits: LoginLimits;
};

// Kept on globalThis: Next.js may load a module once per bundle, and the two routes of a flow are two bundles.
const KEY = Symbol.for('wartungszentrale.console');
const holders = globalThis as unknown as Record<symbol, Promise<Context> | undefined>;

// Made at the first call, never while a module loads: next build loads every route without the variables. A creation
// that failed is not kept: the next call tries again.
export async function context(): Promise<Context> {
  const ready = holders[KEY] ?? create();
  holders[KEY] = ready;
  try {
    return await ready;
  } catch (error) {
    if (holders[KEY] === ready) holders[KEY] = undefined;
    throw error;
  }
}

async function create(): Promise<Context> {
  // Read all variables before importing db and prisma: a failed module evaluation stays cached in ESM, so a missing
  // variable on the first call would otherwise keep failing on every later call.
  readEnv();
  const anchors = fileAnchors();
  const consoleConfig = readConsole();
  const [{ pool }, { prisma }] = await Promise.all([import('../../lib/db'), import('../../lib/prisma')]);
  return { pool, prisma, anchors, console: consoleConfig, challenges: new Challenges(), limits: new LoginLimits() };
}
