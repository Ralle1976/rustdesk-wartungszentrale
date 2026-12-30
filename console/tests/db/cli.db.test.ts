import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir, userInfo } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaPg } from '@prisma/adapter-pg';
import { Client, type Pool } from 'pg';
import { PrismaClient } from '../../src/generated/prisma/client';
import { FileAnchors } from '../../src/features/ledger/anchors';
import { AnchorViolationError, appendLedger, type NewLedgerEntry } from '../../src/features/ledger/ledger';
import { ensureDevice, type DeviceContext } from '../../src/features/devices/store';
import { emptyAnchor } from './helpers';
import { startTestDb, type TestDb } from './testdb';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const A = 'MDAwMDAwMDAtMDAwMC00MDAwLTgwMDAtMDAwMDAwMDAwMDAx';
let db!: TestDb;
let owner!: Client;
let pool!: Pool;
let prisma!: PrismaClient;
let context!: DeviceContext;
let anchors: FileAnchors;

beforeAll(async () => {
  db = await startTestDb();
  owner = new Client({ connectionString: db.ownerUrl });
  await owner.connect();
  process.env.APP_DATABASE_URL = db.appUrl;
  ({ pool } = await import('../../src/lib/db'));
  prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: db.appUrl }) });
  // The source of production, with a file of its own for this test. The command line gets the same file. It is
  // still empty here, as after a migration: the first command of the rollout makes the first anchor.
  anchors = new FileAnchors(join(await mkdtemp(join(tmpdir(), 'wartungszentrale-cli-')), 'ankers.jsonl'));
  context = {
    zone: 'kunden', addressTag: '0123456789abcdef', tagOf: () => '0000000000000000', pool, prisma, anchors, admitRegistration: async () => {}, admitAppend: async () => {},
  };
});

afterAll(async () => {
  await prisma?.$disconnect();
  await Promise.all([context?.pool.end(), owner?.end()]);
  await db?.stop();
  if (anchors) await rm(dirname(anchors.path), { recursive: true, force: true });
});

// The call of an operator, through tsx as the npm script runs it, with the address of the application role in the environment.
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

describe('command line', () => {
  it('cli_listsAssignsAndShowsConnections', async () => {
    // The first step after a migration, as the rollout does it: the anchor on the empty chain, through the file of
    // production. From now on the store is never empty; without an anchor nothing is appended to a chain with entries.
    const first = await cli('anchor', 'create');
    expect([first.code, first.stderr]).toEqual([0, '']);
    expect(first.stdout).toMatch(/^Kettenstand angehängt: Eintrag 0, Hash 0{64}, 0 Einträge \([^)]*\)\.\n$/);
    expect(await anchors.newest()).toMatchObject({ seq: emptyAnchor.seq, hash: emptyAnchor.hash, count: emptyAnchor.count });
    expect((await readFile(anchors.path, 'utf8')).trim().split('\n')).toHaveLength(1);

    const tenant = await cli('tenant', 'add', 'Müller GmbH', '--kind', 'customer', '--by', 'Ralle');
    expect([tenant.code, tenant.stderr]).toEqual([0, '']);
    expect(tenant.stdout).toMatch(/^Kunde Müller GmbH angelegt \(customer, Vertragsstatus active, Kennung [0-9a-f-]{36}\)\. Eintrag 1 in der Protokollkette\.\n$/);
    const customer = await prisma.tenant.findFirstOrThrow({ where: { kind: 'customer' } });

    await ensureDevice(context, { id: '123456789', uuid: A }, { lastSeenAt: new Date(), clientVersion: '1005030' });

    const listed = await cli('device', 'list');
    expect(listed.code).toBe(0);
    expect(listed.stdout).toMatch(/Zone\s+RustDesk-ID\s+UUID\s+Zustand\s+Status/);
    // zone, ID, the beginning of the UUID, state, status, tenant, name, client version; IDs between brackets
    expect(listed.stdout).toMatch(/kunden\s+\[123456789\]\s+\[MDAwMDAwMDAt\]\s+pending\s+online\s+–\s+–\s+1005030/);

    const assigned = await cli('device', 'assign', '123456789', 'Müller GmbH', '--by', 'Ralle');
    expect(assigned).toEqual({
      code: 0,
      stdout: 'Gerät [123456789] ist dem Kunden Müller GmbH zugeordnet (Zustand active). Eintrag 2 in der Protokollkette.\n',
      stderr: '',
    });
    expect(await prisma.device.findMany()).toMatchObject([{ state: 'active', tenant_id: customer.id }]);
    // Who carries the change: the name given, and the account of the operating system the command ran under.
    const { rows } = await pool.query<{ nutzlast: Record<string, unknown> }>('SELECT nutzlast FROM public.ledger_entry WHERE seq = 2');
    expect(rows[0].nutzlast).toMatchObject({ type: 'device_assign', by: 'Ralle', os_user: userInfo().username });

    for (const action of ['new', 'close']) {
      const entry: NewLedgerEntry = {
        kind: 'SESSION',
        payload: {
          type: 'connection',
          reported: { id: '123456789', uuid: A, conn_id: '853', session_id: '0', nonce: `n-${action}`, action },
          observed: {
            zone: 'kunden', device_state: 'active', received_at: '2026-11-25T17:00:25.750Z',
            address_tag: '0123456789abcdef', address_changed: false,
          },
        },
      };
      await appendLedger(pool, entry, anchors);
    }

    const connections = await cli('connection', 'list', '--device', '123456789');
    expect(connections.code).toBe(0);
    expect(connections.stdout).toMatch(/Zone\s+RustDesk-ID\s+UUID\s+Verb\.-Nr\./);
    expect(connections.stdout).toMatch(/kunden\s+\[123456789\]\s+\[MDAwMDAwMDAt\]\s+1\s+/);
    expect(connections.stdout).toContain('Seite 1, 1 Zeile, Limit 100');
  });

  it('cli_refusesAnAnchorOnAChainThatFailsTheVerification', async () => {
    // Four entries so far: tenant_add, device_assign and the two reports of the session. The owner changes the text
    // of the first entry behind the trigger's back and leaves its hash: only the verification of the whole chain shows it.
    const { rows: [row] } = await pool.query<{ nutzlast_canonical: string }>(
      'SELECT nutzlast_canonical FROM public.ledger_entry WHERE seq = 1');
    await owner.query('ALTER TABLE public.ledger_entry DISABLE TRIGGER ledger_entry_immutable');
    await owner.query(`UPDATE public.ledger_entry SET nutzlast_canonical = '{"type":"connection","reported":{"id":"9"}}' WHERE seq = 1`);
    await owner.query('ALTER TABLE public.ledger_entry ENABLE TRIGGER ledger_entry_immutable');
    const before = await readFile(anchors.path, 'utf8');
    const refused = await cli('anchor', 'create');
    // The alarm names its code, the reason and the entry. Nothing was appended to the file.
    expect([refused.code, refused.stdout, refused.stderr]).toEqual([1, '', 'Fehler: alarm LEDGER_VERIFY_FAILED: reason HASH at entry 1\n']);
    expect(await readFile(anchors.path, 'utf8')).toBe(before);
    // The repair: the owner puts the text back. The chain verifies, and the anchor is made at its head.
    await owner.query('ALTER TABLE public.ledger_entry DISABLE TRIGGER ledger_entry_immutable');
    await owner.query('UPDATE public.ledger_entry SET nutzlast_canonical = $1 WHERE seq = 1', [row.nutzlast_canonical]);
    await owner.query('ALTER TABLE public.ledger_entry ENABLE TRIGGER ledger_entry_immutable');
    const created = await cli('anchor', 'create');
    expect([created.code, created.stderr]).toEqual([0, '']);
    expect(created.stdout).toMatch(/^Kettenstand angehängt: Eintrag 4, Hash [0-9a-f]{64}, 4 Einträge \([^)]*\)\.\n$/);
    expect(await anchors.newest()).toMatchObject({ seq: 4n, count: 4 });
    expect((await readFile(anchors.path, 'utf8')).trim().split('\n')).toHaveLength(2);
  });

  it('cli_refusesAnAppendAndAnAnchorBehindTheAnchor', async () => {
    // The owner rewinds the chain, as a restored backup would.
    await owner.query('ALTER TABLE public.ledger_entry DISABLE TRIGGER ledger_entry_immutable');
    await owner.query('DELETE FROM public.ledger_entry WHERE seq > 2');
    await owner.query('ALTER TABLE public.ledger_entry ENABLE TRIGGER ledger_entry_immutable');
    // The file is the source: the chain is behind its newest anchor (entry 4, the test before). Nothing is appended,
    // and no anchor is made for a chain like this.
    const entry: NewLedgerEntry = { kind: 'SESSION', payload: { after: 'a restored backup' } };
    await expect(appendLedger(pool, entry, anchors)).rejects.toBeInstanceOf(AnchorViolationError);
    const refused = await cli('anchor', 'create');
    expect([refused.code, refused.stdout, refused.stderr]).toEqual([
      1, '', 'Fehler: alarm LEDGER_ANCHOR_VIOLATION: comparison behind, anchor 4, head 2\n',
    ]);
    expect((await readFile(anchors.path, 'utf8')).trim().split('\n')).toHaveLength(2);
  });

  it('cli_refusesWhatItDoesNotUnderstand', async () => {
    const before = await count();
    const calls: [string[], string][] = [
      [['device', 'remove'], 'Unbekannter Aufruf: device remove'],
      [['device', 'list', '--by', 'x'], 'device list kennt --by nicht'],
      [['device', 'list', '--remove'], 'Unbekannte Angabe: --remove'],
      [['device', 'assign', '1', 'A'], '--by nennt, wer die Änderung trägt'],
      [['device', 'assign', '1', 'A', '--by'], 'Die Angabe --by braucht einen Wert'],
      [['connection', 'list', '--limit', '0'], '--limit braucht eine ganze Zahl ab 1'],
      [['tenant', 'add', 'Noch eins', '--kind', 'internal', '--by', 'x'], 'Es gibt bereits einen internen Kunden'],
      // The name stands in the chain for good: as long as a name of a person, and without a control character.
      [['tenant', 'add', 'Noch eins', '--kind', 'customer', '--by', 'x'.repeat(101)], 'Der Name muss 1 bis 100 Zeichen haben'],
      [['device', 'assign', '1', 'A', '--by', 'Ralle\u0007'], 'Der Name muss 1 bis 100 Zeichen haben'],
    ];
    for (const [args, text] of calls) {
      const refused = await cli(...args);
      expect([refused.code, refused.stderr]).toEqual([1, expect.stringContaining(`Fehler: ${text}`)]);
    }
    // None of it wrote to the chain.
    expect(await count()).toBe(before);
  });
});
