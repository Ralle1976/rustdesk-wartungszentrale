import { afterAll, beforeAll, expect, it } from 'vitest';
import { PrismaPg } from '@prisma/adapter-pg';
import { Client } from 'pg';
import { PrismaClient } from '../../src/generated/prisma/client';
import { sqlstate } from './helpers';
import { startTestDb, type TestDb } from './testdb';

let db!: TestDb;
let app!: Client;
let prisma!: PrismaClient;

const TABLES = ['console_session', 'invitation', 'passkey', 'person', 'recovery_code'];
const NOW = new Date('2026-11-26T10:00:00.000Z');

beforeAll(async () => {
  db = await startTestDb();
  app = new Client({ connectionString: db.appUrl });
  prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: db.appUrl }) });
  await app.connect();
});

afterAll(async () => {
  await prisma?.$disconnect();
  await app?.end();
  await db?.stop();
});

const person = (name: string, role: string, state = 'invited') =>
  app.query('INSERT INTO person (name, role, state, created_at) VALUES ($1, $2, $3, now())', [name, role, state]);

it('persons_tablesAndColumnsAsPlanned', async () => {
  const columns = await app.query<{ column: string }>(`
    SELECT table_name || '.' || column_name AS column
    FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = ANY($1::text[])
    ORDER BY table_name, ordinal_position`, [TABLES]);
  // Ordered by table name.
  expect(columns.rows.map((row) => row.column)).toEqual([
    'console_session.id', 'console_session.person_id', 'console_session.token_hash', 'console_session.user_agent',
    'console_session.created_at', 'console_session.last_seen_at', 'console_session.verified_at', 'console_session.ended_at',
    'invitation.id', 'invitation.kind', 'invitation.person_id', 'invitation.word_hash', 'invitation.created_at',
    'invitation.expires_at', 'invitation.used_at',
    'passkey.id', 'passkey.person_id', 'passkey.credential_id', 'passkey.public_key', 'passkey.counter',
    'passkey.transports', 'passkey.aaguid', 'passkey.device_type', 'passkey.backed_up', 'passkey.created_at',
    'passkey.last_used_at', 'passkey.revoked_at',
    'person.id', 'person.name', 'person.role', 'person.state', 'person.created_at',
    'recovery_code.id', 'recovery_code.person_id', 'recovery_code.code_hash', 'recovery_code.created_at', 'recovery_code.used_at',
  ]);
});

it('persons_databaseRefusesWhatBreaksTheRules', async () => {
  expect(await sqlstate(person('Ralle', 'owner'))).toBe('00000');
  // One owner, and one person per name.
  expect(await sqlstate(person('Zweiter', 'owner'))).toBe('23505');
  expect(await sqlstate(person('Ralle', 'admin'))).toBe('23505');
  for (const [name, role, state] of [['Chef', 'root', 'invited'], ['Boss', 'owner', 'lost'], ['', 'admin', 'invited']]) {
    expect(await sqlstate(person(name, role, state))).toBe('23514');
  }
  expect(await sqlstate(person('L'.repeat(101), 'admin'))).not.toBe('00000');
  expect(await sqlstate(person('Admina', 'admin'))).toBe('00000');

  const { rows: [{ id: owner }] } = await app.query<{ id: string }>("SELECT id FROM person WHERE name = 'Ralle'");
  const key = (credential: string, device: string) => app.query(
    'INSERT INTO passkey (person_id, credential_id, public_key, counter, device_type, backed_up, created_at) VALUES ($1, $2, $3, 0, $4, false, now())',
    [owner, credential, 'cHJ1ZWZ1bmc', device]);
  expect(await sqlstate(key('schluessel-1', 'singleDevice'))).toBe('00000');
  expect(await sqlstate(key('schluessel-1', 'singleDevice'))).toBe('23505');
  expect(await sqlstate(key('schluessel-2', 'cloud'))).toBe('23514');
  expect(await sqlstate(app.query('UPDATE passkey SET counter = -1'))).toBe('23514');

  const session = (hash: string) => app.query(
    'INSERT INTO console_session (person_id, token_hash, created_at, last_seen_at) VALUES ($1, $2, now(), now())', [owner, hash]);
  expect(await sqlstate(session('a'.repeat(64)))).toBe('00000');
  expect(await sqlstate(session('abc'))).toBe('23514');

  const invitation = (kind: string, hash: string) => app.query(
    'INSERT INTO invitation (kind, person_id, word_hash, created_at, expires_at) VALUES ($1, $2, $3, now(), now())', [kind, owner, hash]);
  expect(await sqlstate(invitation('invite', 'b'.repeat(64)))).toBe('00000');
  expect(await sqlstate(invitation('other', 'c'.repeat(64)))).toBe('23514');
  expect(await sqlstate(invitation('invite', 'kein Hash'))).toBe('23514');

  const code = (hash: string) => app.query(
    'INSERT INTO recovery_code (person_id, code_hash, created_at) VALUES ($1, $2, now())', [owner, hash]);
  expect(await sqlstate(code('d'.repeat(64)))).toBe('00000');
  expect(await sqlstate(code('D'.repeat(64)))).toBe('23514');
});

it('persons_applicationRoleReadsAndWritesButNeverDeletes', async () => {
  const privileges = await app.query<{ object: string; privilege: string; granted: boolean }>(`
    SELECT o AS object, p AS privilege, has_table_privilege('wartung_app', o, p) AS granted
    FROM unnest($1::text[]) AS o CROSS JOIN unnest($2::text[]) AS p`,
  [TABLES, ['SELECT', 'INSERT', 'UPDATE', 'DELETE']]);
  const granted = Object.fromEntries(privileges.rows.map((row): [string, boolean] => [`${row.object}:${row.privilege}`, row.granted]));
  for (const table of TABLES) {
    expect(granted[`${table}:SELECT`], table).toBe(true);
    expect(granted[`${table}:INSERT`], table).toBe(true);
    expect(granted[`${table}:UPDATE`], table).toBe(true);
    expect(granted[`${table}:DELETE`], table).toBe(false);
    expect(await sqlstate(app.query(`DELETE FROM ${table}`)), table).toBe('42501');
  }
});

it('persons_roundTripThroughPrisma', async () => {
  const person = await prisma.person.create({ data: { name: 'Person Eins', role: 'admin', state: 'invited', created_at: NOW } });
  const key = await prisma.passkey.create({
    data: { person_id: person.id, credential_id: 'c2NobHVlc3NlbA', public_key: 'cHJ1ZWZ1bmc', device_type: 'singleDevice', backed_up: false, created_at: NOW },
  });
  expect(key).toMatchObject({ counter: 0n, revoked_at: null, last_used_at: null });
  const invitation = await prisma.invitation.create({
    data: { kind: 'invite', person_id: person.id, word_hash: 'a'.repeat(64), created_at: NOW, expires_at: new Date('2026-11-26T10:15:00.000Z') },
  });
  const session = await prisma.console_session.create({ data: { person_id: person.id, token_hash: 'b'.repeat(64), created_at: NOW, last_seen_at: NOW } });
  const code = await prisma.recovery_code.create({ data: { person_id: person.id, code_hash: 'c'.repeat(64), created_at: NOW } });
  expect(await prisma.person.findMany({ where: { id: person.id }, include: { passkeys: true, invitations: true, console_sessions: true, recovery_codes: true } })).toMatchObject([{
    id: person.id, name: 'Person Eins', role: 'admin', state: 'invited',
    passkeys: [{ id: key.id }], invitations: [{ id: invitation.id }], console_sessions: [{ id: session.id, verified_at: null }],
    recovery_codes: [{ id: code.id }],
  }]);
  const later = new Date('2026-11-26T10:30:00.000Z');
  await prisma.passkey.update({ where: { id: key.id }, data: { counter: 3n, last_used_at: later, revoked_at: later } });
  expect(await prisma.passkey.findUniqueOrThrow({ where: { credential_id: 'c2NobHVlc3NlbA' } })).toMatchObject({ counter: 3n, revoked_at: later });
  expect(await prisma.person.updateMany({ where: { id: person.id, state: 'invited' }, data: { state: 'active' } })).toMatchObject({ count: 1 });
  await expect(prisma.person.delete({ where: { id: person.id } })).rejects.toThrow();
});

it('persons_holdsTheIndexForChangedAddresses', async () => {
  const { rows } = await app.query<{ indexdef: string }>(
    "SELECT indexdef FROM pg_indexes WHERE indexname = 'ledger_entry_address_changed'");
  // A device whose reports came from another address is marked on the device page: this index holds exactly those entries.
  expect(rows[0].indexdef).toContain('address_changed');
});
