import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaPg } from '@prisma/adapter-pg';
import { Client, type Pool } from 'pg';
import { PrismaClient } from '../../src/generated/prisma/client';
import { FileAnchors } from '../../src/features/ledger/anchors';
import { createAnchor } from '../../src/features/ledger/ledger';
import { TENANT_NAME_SENTENCE } from '../../src/features/devices/tenantRule';
import { startTestDb, testPool, type TestDb } from './testdb';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));

let db!: TestDb;
let owner!: Client;
let pool!: Pool;
let prisma!: PrismaClient;
let anchors!: FileAnchors;

beforeAll(async () => {
  db = await startTestDb();
  owner = new Client({ connectionString: db.ownerUrl });
  pool = testPool(db.appUrl);
  prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: db.appUrl }) });
  await owner.connect();
  // The store as the rollout leaves it: the first anchor on the empty chain, in a file of its own for this test.
  anchors = new FileAnchors(join(await mkdtemp(join(tmpdir(), 'wartungszentrale-mandanten-cli-')), 'ankers.jsonl'));
  await anchors.append(await createAnchor(pool, anchors));
});

afterAll(async () => {
  await prisma?.$disconnect();
  await Promise.all([owner?.end(), pool?.end()]);
  await db?.stop();
  if (anchors) await rm(dirname(anchors.path), { recursive: true, force: true });
});

// The call of an operator, through tsx as the npm script runs it, with the address of the application in the environment.
type Outcome = { code: number; stdout: string; stderr: string };
async function cli(...args: string[]): Promise<Outcome> {
  try {
    const { stdout, stderr } = await promisify(execFile)(
      process.execPath,
      [join(ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs'), 'src/cli/main.ts', ...args],
      { cwd: ROOT, env: { ...process.env, APP_DATABASE_URL: db.appUrl, ANCHOR_FILE: anchors.path }, windowsHide: true },
    );
    return { code: 0, stdout, stderr };
  } catch (error) {
    const failed = error as { code: number; stdout: string; stderr: string };
    return { code: failed.code, stdout: failed.stdout, stderr: failed.stderr };
  }
}

const count = async (): Promise<number> =>
  (await pool.query<{ count: number }>('SELECT count(*)::int AS count FROM public.ledger_entry')).rows[0].count;

// tenant add of the command line against the rules of the page /geraete: what it refuses, and what it stores.
describe('tenant add', () => {
  it('refusesWhatThePageRefusesAndWritesNoEntry', async () => {
    const before = await count();
    const refused = [
      ['tenant', 'add', 'Müller\u0007 GmbH', '--kind', 'customer', '--by', 'Ralle'],
      ['tenant', 'add', 'x'.repeat(201), '--kind', 'customer', '--by', 'Ralle'],
    ];
    for (const args of refused) {
      const outcome = await cli(...args);
      expect([outcome.code, outcome.stdout]).toEqual([1, '']);
      expect(outcome.stderr).toContain(`Fehler: ${TENANT_NAME_SENTENCE}`);
    }
    // The refusal comes before the entry: a tenant nobody may make leaves no trace in the chain.
    expect(await count()).toBe(before);
    expect(await prisma.tenant.count({ where: { kind: 'customer' } })).toBe(0);
  });

  it('storesTheNameAndTheStatusTheWayThePageDoes', async () => {
    const created = await cli('tenant', 'add', '  Nordwerk GmbH  ', '--kind', 'customer', '--by', 'Ralle', '--status', '');
    expect([created.code, created.stderr]).toEqual([0, '']);
    expect(created.stdout).toMatch(
      /^Kunde Nordwerk GmbH angelegt \(customer, Vertragsstatus active, Kennung [0-9a-f-]{36}\)\. Eintrag \d+ in der Protokollkette\.\n$/,
    );
    const stored = await prisma.tenant.findFirstOrThrow({ where: { kind: 'customer' } });
    expect(stored).toMatchObject({ name: 'Nordwerk GmbH', kind: 'customer', contract_status: 'active' });
    // The entry carries what was stored, not what was typed.
    const { rows } = await pool.query<{ nutzlast: { tenant: { name: string; contract_status: string } } }>(
      'SELECT nutzlast FROM public.ledger_entry WHERE seq = 1');
    expect(rows[0].nutzlast.tenant).toEqual({ id: stored.id, name: 'Nordwerk GmbH', kind: 'customer', contract_status: 'active' });

    const long = await cli('tenant', 'add', 'Haus Nord', '--kind', 'customer', '--by', 'Ralle', '--status', `  ${'x'.repeat(80)}  `);
    expect([long.code, long.stderr]).toEqual([0, '']);
    // The answer names the status that was stored: a cut is visible to the operator.
    expect(long.stdout).toContain(`Vertragsstatus ${'x'.repeat(64)}`);
    expect(await prisma.tenant.findFirstOrThrow({ where: { name: 'Haus Nord' } })).toMatchObject({ contract_status: 'x'.repeat(64) });
  });
});
