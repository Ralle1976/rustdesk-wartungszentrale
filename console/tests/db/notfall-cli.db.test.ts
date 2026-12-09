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
  anchors = new FileAnchors(join(await mkdtemp(join(tmpdir(), 'wartungszentrale-notfall-cli-')), 'ankers.jsonl'));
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

// A device row of the customer zone, written the way the device interface writes one, so the test stays on the same
// shape as production.
async function deviceRow(rustdeskId: string, uuid: string, tenantId: string | null): Promise<{ id: string; state: string }> {
  const { rows } = await pool.query<{ id: string; state: string }>(
    `INSERT INTO public.device (id, rustdesk_id, device_uuid, zone, state, tenant_id, first_seen_at, last_seen_at, address_tag_last)
     VALUES (gen_random_uuid(), $1, $2, 'kunden', $3, $4, now(), now(), '0123456789abcdef') RETURNING id, state`,
    [rustdeskId, uuid, tenantId === null ? 'pending' : 'active', tenantId],
  );
  return rows[0];
}

it('cli_locksAndGivesBackDevices', async () => {
  const tenant = await prisma.tenant.create({ data: { name: 'Praxis Suedstern', kind: 'customer', contract_status: 'active' } });
  const A = await deviceRow('9000000001', 'QUFBQUFBQUFBQUFBQUFBQUFBQUFB', tenant.id);
  const B = await deviceRow('9000000001', 'QkJCQkJCQkJCQkJCQkJCQkJCQkJC', null);
  const C = await deviceRow('9000000009', 'Q0NDQ0NDQ0NDQ0NDQ0NDQ0NDQ0ND', null);

  const boot = await cli('person', 'bootstrap', '--name', 'Ralle');
  expect([boot.code, boot.stderr]).toEqual([0, '']);
  const ownerRow = await prisma.person.findFirstOrThrow({ where: { role: 'owner' } });
  await registerPasskey(model, { personId: ownerRow.id, invitationId: await openWord(model, ownerRow.id), key: key('schluessel-owner') }, self({ id: ownerRow.id, name: 'Ralle', role: 'owner', state: 'invited' }), anchors);

  const unknown = await cli('device', 'lock', '9000000042', '--by', 'Ralle');
  expect([unknown.code, unknown.stderr]).toEqual([1, 'Fehler: Es gibt kein Gerät mit der RustDesk-ID [9000000042].\n']);

  const ambiguous = await cli('device', 'lock', '9000000001', '--by', 'Ralle');
  expect([ambiguous.code, ambiguous.stderr]).toEqual([1, expect.stringContaining('nennt 2 Geräte')]);
  expect(ambiguous.stderr).toContain('--uuid');

  const locked = await cli('device', 'lock', '9000000001', '--uuid', 'QUFB', '--by', 'Ralle');
  expect([locked.code, locked.stderr]).toEqual([0, '']);
  expect(locked.stdout).toContain('Gerät [9000000001] ist gesperrt (Zustand disabled)');
  expect(locked.stdout).toMatch(/Eintrag \d+ in der Protokollkette\./);
  expect((await pool.query<{ state: string }>('SELECT state FROM public.device WHERE id = $1', [A.id])).rows[0].state).toBe('disabled');
  expect((await pool.query<{ state: string }>('SELECT state FROM public.device WHERE id = $1', [C.id])).rows[0].state).toBe('pending');

  const again = await cli('device', 'lock', '9000000001', '--uuid', 'QUFB', '--by', 'Ralle');
  expect([again.code, again.stderr]).toEqual([1, 'Fehler: Das Gerät [9000000001] ist bereits gesperrt.\n']);

  const noTenant = await cli('device', 'unlock', '9000000001', '--uuid', 'QkJC', '--by', 'Ralle');
  expect([noTenant.code, noTenant.stderr]).toEqual([1, 'Fehler: Das Gerät [9000000001] gehört keinem Kunden. Erst zuordnen, dann freigeben.\n']);

  const unlocked = await cli('device', 'unlock', '9000000001', '--uuid', 'QUFB', '--by', 'Ralle');
  expect([unlocked.code, unlocked.stderr]).toEqual([0, '']);
  expect(unlocked.stdout).toContain('Gerät [9000000001] ist freigegeben (Zustand active)');
  const entries = await pool.query<{ nutzlast: Record<string, unknown> }>(
    "SELECT nutzlast FROM public.ledger_entry WHERE nutzlast->>'type' IN ('device_disable', 'device_enable') ORDER BY seq",
  );
  expect(entries.rows).toHaveLength(2);
  expect(entries.rows[0].nutzlast).toMatchObject({
    type: 'device_disable', previous_state: 'active',
    device: { rustdesk_id: '9000000001', zone: 'kunden' },
    by: 'Ralle', os_user: userInfo().username,
  });
  expect(entries.rows[1].nutzlast).toMatchObject({ type: 'device_enable', previous_state: 'disabled' });
});

it('cli_locksPersonsAndResetsTheirPasskey', async () => {
  const add = await cli('person', 'add', 'Admina', 'admin', '--by', 'Ralle');
  expect([add.code, add.stderr]).toEqual([0, '']);
  const admina = await prisma.person.findFirstOrThrow({ where: { name: 'Admina' } });
  await registerPasskey(model, { personId: admina.id, invitationId: await openWord(model, admina.id), key: key('schluessel-admina') }, self({ id: admina.id, name: 'Admina', role: 'admin', state: 'invited' }), anchors);

  const list = await cli('person', 'list');
  expect([list.code, list.stderr]).toEqual([0, '']);
  const rows = list.stdout.split('\n').filter((row) => /^(Admina|Ralle)\s/.test(row));
  expect(rows[0]).toMatch(/^Admina\s+admin\s+active\s+1\s+–$/);
  expect(rows[1]).toMatch(/^Ralle\s+owner\s+active\s+1\s+0$/);

  const nobody = await cli('person', 'lock', 'Niemand', '--by', 'Ralle');
  expect([nobody.code, nobody.stderr]).toEqual([1, 'Fehler: Es gibt keine Person mit dem Namen „Niemand“.\n']);

  const unknownCarrier = await cli('person', 'lock', 'Admina', '--by', 'Niemand');
  expect([unknownCarrier.code, unknownCarrier.stderr]).toEqual([1, 'Fehler: Es gibt keine Person mit dem Namen „Niemand“.\n']);

  const ownerLock = await cli('person', 'lock', 'Ralle', '--by', 'Admina');
  expect([ownerLock.code, ownerLock.stderr]).toEqual([1, 'Fehler: Den Eigentümer lässt sich nicht sperren. Der Weg zurück für den Eigentümer sind die Wiederherstellungscodes.\n']);

  // The passkey is reset first: the keys go, the open word stays — until the lock lets it expire.
  const reset = await cli('person', 'passkey-reset', 'Admina', '--by', 'Ralle');
  expect([reset.code, reset.stderr]).toEqual([0, '']);
  expect(reset.stdout).toContain('Passkey zurückgesetzt: Admina (admin)');
  expect(reset.stdout).toMatch(new RegExp(WORD));
  expect((await pool.query<{ count: number }>('SELECT count(*)::int AS count FROM public.passkey WHERE person_id = $1 AND revoked_at IS NULL', [admina.id])).rows[0].count).toBe(0);

  const locked = await cli('person', 'lock', 'Admina', '--by', 'Ralle');
  expect([locked.code, locked.stderr]).toEqual([0, '']);
  expect(locked.stdout).toContain('Person „Admina“ ist gesperrt');
  expect((await pool.query<{ state: string }>('SELECT state FROM public.person WHERE name = $1', ['Admina'])).rows[0].state).toBe('disabled');

  const again = await cli('person', 'lock', 'Admina', '--by', 'Ralle');
  expect([again.code, again.stderr]).toEqual([1, 'Fehler: „Admina“ ist bereits gesperrt.\n']);

  // The lock let the open word expire; without key, link or word the unlock is refused — the deadlock the fix removes.
  const earlyUnlock = await cli('person', 'unlock', 'Admina', '--by', 'Ralle');
  expect(earlyUnlock.code).toBe(1);
  expect(earlyUnlock.stderr).toContain('hat keinen Passkey');

  // The reset on the locked person issues the named way back: word, then unlock.
  const reset2 = await cli('person', 'passkey-reset', 'Admina', '--by', 'Ralle');
  expect([reset2.code, reset2.stderr]).toEqual([0, '']);
  expect(reset2.stdout).toContain('Passkey zurückgesetzt: Admina (admin)');
  expect(reset2.stdout).toMatch(new RegExp(WORD));

  // The word of the reset is the way back in: the unlock succeeds where it was refused before.
  const unlocked = await cli('person', 'unlock', 'Admina', '--by', 'Ralle');
  expect([unlocked.code, unlocked.stderr]).toEqual([0, '']);
  expect(unlocked.stdout).toContain('Person „Admina“ ist wieder freigeschaltet');

  // Two unused words exist (the expired one of the first reset, the open one of the second): take the latest.
  const word2 = await prisma.invitation.findFirstOrThrow({ where: { person_id: admina.id, used_at: null }, orderBy: { created_at: 'desc' } });
  await registerPasskey(model, { personId: admina.id, invitationId: word2.id, key: key('schluessel-admina-2') }, self({ id: admina.id, name: 'Admina', role: 'admin', state: 'active' }), anchors);

  const entries = await pool.query<{ type: string }>(
    "SELECT nutzlast->>'type' AS type FROM public.ledger_entry WHERE nutzlast->'person'->>'name' = 'Admina' ORDER BY seq",
  );
  expect(entries.rows.map((row) => row.type)).toEqual([
    'person_add', 'passkey_add', 'person_enable', 'passkey_reset', 'person_disable', 'passkey_reset', 'person_enable', 'passkey_add',
  ]);
});

it('cli_refusesNotfallCallsItDoesNotUnderstand', async () => {
  const calls: string[][] = [
    ['device', 'lock'],
    ['device', 'unlock'],
    ['person', 'lock', 'Admina'],
    ['person', 'unlock', 'Admina'],
    ['person', 'passkey-reset'],
    ['person', 'list', '--extra', 'x'],
    ['person', 'lock', 'Admina', '--extra', 'x'],
  ];
  for (const call of calls) {
    const refused = await cli(...call);
    expect(refused.code, call.join(' ')).toBe(1);
    expect(refused.stderr, call.join(' ')).toContain('Aufruf:');
  }
  const noArgs = await cli('device', 'lock');
  expect(noArgs.stderr).toContain('device lock erwartet 1 Angabe');
  const noBy = await cli('person', 'lock', 'Admina');
  expect(noBy.stderr).toContain('--by nennt, wer die Änderung trägt');
  const unknownOption = await cli('person', 'list', '--extra', 'x');
  expect(unknownOption.stderr).toContain('Unbekannte Angabe: --extra');
});
