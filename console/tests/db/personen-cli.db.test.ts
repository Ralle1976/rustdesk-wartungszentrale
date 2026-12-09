import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir, userInfo } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { PrismaPg } from '@prisma/adapter-pg';
import { Client, type Pool } from 'pg';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { PrismaClient } from '../../src/generated/prisma/client';
import type { AdminDb } from '../../src/features/devices/admin';
import { FileAnchors } from '../../src/features/ledger/anchors';
import { createAnchor } from '../../src/features/ledger/ledger';
import { registerPasskey } from '../../src/features/persons/register';
import { key, openWord, self } from './persons';
import { startTestDb, testPool, type TestDb } from './testdb';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const WORD = '[0-9a-f]{5}(-[0-9a-f]{5}){3}';

let db!: TestDb;
let owner!: Client;
let pool!: Pool;
let prisma!: PrismaClient;
let model!: AdminDb;
let anchors!: FileAnchors;

beforeAll(async () => {
  db = await startTestDb();
  owner = new Client({ connectionString: db.ownerUrl });
  pool = testPool(db.appUrl);
  prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: db.appUrl }) });
  await owner.connect();
  anchors = new FileAnchors(join(await mkdtemp(join(tmpdir(), 'wartungszentrale-personen-cli-')), 'ankers.jsonl'));
  await anchors.append(await createAnchor(pool, anchors));
  model = { pool, prisma };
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

it('cli_bootstrapsAndInvitesPersons', async () => {
  const boot = await cli('person', 'bootstrap', '--name', 'Ralle');
  expect([boot.code, boot.stderr]).toEqual([0, '']);
  expect(boot.stdout).toMatch(new RegExp(`^Eigentümer angelegt: Ralle \\(owner\\)\\. Einrichtungswort: ${WORD}\\nGültig bis \\S+ \\(15 Minuten\\), einmalig\\. Auf /einrichtung eingeben\\.\\n$`));
  const first = await prisma.person.findFirstOrThrow({ where: { role: 'owner' } });
  expect(first).toMatchObject({ name: 'Ralle', state: 'invited', created_at: expect.any(Date) });

  // Without a key the owner is not active and carries no change.
  const early = await cli('person', 'add', 'Admina', 'admin', '--by', 'Ralle');
  expect([early.code, early.stderr]).toEqual([1, 'Fehler: „Ralle“ ist keine aktive Person, die Personen ändern darf.\n']);

  await registerPasskey(model, { personId: first.id, invitationId: await openWord(model, first.id), key: key('schluessel-1') }, self({ id: first.id, name: 'Ralle', role: 'owner', state: 'invited' }), anchors);

  const invited = await cli('person', 'add', 'Admina', 'admin', '--by', 'Ralle');
  expect([invited.code, invited.stderr]).toEqual([0, '']);
  expect(invited.stdout).toMatch(new RegExp(`^Person angelegt: Admina \\(admin\\)\\. Einrichtungswort: ${WORD}\\n`));
  const { rows } = await pool.query<{ nutzlast: Record<string, unknown> }>("SELECT nutzlast FROM public.ledger_entry WHERE nutzlast->>'type' = 'person_add' ORDER BY seq");
  expect(rows[1].nutzlast).toMatchObject({ person: { name: 'Admina', role: 'admin' }, by: 'Ralle', by_role: 'owner', os_user: userInfo().username, verified_at: null });

  // The auditor role is one the page offers as well: the command line is not the narrower way in.
  const auditor = await cli('person', 'add', 'Prueferin', 'auditor', '--by', 'Ralle');
  expect([auditor.code, auditor.stderr]).toEqual([0, '']);
  expect(auditor.stdout).toMatch(/^Person angelegt: Prueferin \(auditor\)\. Einrichtungswort: /);

  for (const [args, message] of [
    [['person', 'add', 'Boss', 'owner', '--by', 'Ralle'], 'Die Rolle muss admin, technician, auditor oder observer sein.'],
    [['person', 'add', 'Admina', 'admin', '--by', 'Niemand'], 'Es gibt keine Person mit dem Namen „Niemand“.'],
    [['person', 'bootstrap', '--name', 'Anderer'], 'Es gibt bereits einen Eigentümer'],
  ] as [string[], string][]) {
    const refused = await cli(...args);
    expect([refused.code, refused.stderr]).toEqual([1, expect.stringContaining(`Fehler: ${message}`)]);
  }
});

it('cli_refusesPersonCallsItDoesNotUnderstand', async () => {
  for (const [args, piece] of [
    [['person', 'add', 'NurEinName', '--by', 'Ralle'], 'person add erwartet 2 Angaben'],
    [['person', 'bootstrap'], 'person bootstrap braucht --name <name>'],
    [['person', 'add', 'A', 'admin', '--by', 'Ralle', '--extra', '1'], 'Unbekannte Angabe: --extra'],
    [['person', 'add', 'A', 'admin', '--by', 'Ralle', '--kind', 'customer'], 'person add kennt --kind nicht'],
    [['person', 'add', 'A', 'admin', '--by'], 'Die Angabe --by braucht einen Wert'],
  ] as [string[], string][]) {
    const refused = await cli(...args);
    expect(refused.code, piece).toBe(1);
    expect(refused.stderr).toContain(`Fehler: ${piece}`);
    expect(refused.stderr).toContain('Aufruf:');
  }
});
