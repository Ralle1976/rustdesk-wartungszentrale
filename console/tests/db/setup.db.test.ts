import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { Client } from 'pg';
import { INSERT, sqlstate } from './helpers';
import { redact, startTestDb, type TestDb } from './testdb';

// SHA-256 values computed outside the application (see the plan), so the trigger has to hash the
// kind and the UTF-8 text exactly like Node does. The text of an entry is its number, a newline,
// the previous hash, a newline, the kind, a newline, the payload text: the first entry of a chain
// and a second one with an umlaut, both SESSION, and a third one of the kind ADMIN.
const FIRST_HASH = 'd368be436d3e9f4d649078568e5cbdf27c3b940d5d7ccfde5ff329e2e17a971b';
const SECOND_HASH = '88139bd794e7bdeaf5f307812f714e5d848c3185c2d9cf628ca85dd5dc0c3279';
const THIRD_HASH = 'ed627b4b21504e39d81713ae61bd088ff497f371d1973ecd6dbe72d573b4feec';

// Both roles as db/roles.sql creates them.
const NO_FURTHER_RIGHTS = { superuser: false, createRole: false, createDatabase: false, login: true, bypassRls: false };

let db: TestDb | undefined;
let owner!: Client;
let app!: Client;

beforeAll(async () => {
  db = await startTestDb();
  owner = new Client({ connectionString: db.ownerUrl });
  app = new Client({ connectionString: db.appUrl });
  await owner.connect();
  await app.connect();
});

afterAll(async () => {
  // Also when ending a client fails: the cluster must stop, or it keeps the port from the next file.
  await Promise.allSettled([owner?.end(), app?.end()]);
  await db?.stop();
});

it('database_startsOnThisMachine', async () => {
  const version = await owner.query<{ version: string }>('SELECT version()');
  expect(version.rows[0].version).toContain('PostgreSQL 17.12');
  const ownerRole = await owner.query<{ current_user: string }>('SELECT current_user');
  expect(ownerRole.rows[0].current_user).toBe('wartung_owner');
  const appRole = await app.query<{ current_user: string }>('SELECT current_user');
  expect(appRole.rows[0].current_user).toBe('wartung_app');
});

it('database_starts_migratesAndGrants', async () => {
  const table = await owner.query<{ name: string | null }>(`SELECT to_regclass('public.ledger_entry') AS name`);
  expect(table.rows[0].name).toBe('ledger_entry');

  const triggers = await owner.query<{ name: string }>(`
    SELECT tgname AS name FROM pg_trigger
    WHERE tgrelid = 'public.ledger_entry'::regclass AND NOT tgisinternal ORDER BY tgname`);
  // The two counter triggers belong to the length in public.ledger_counter (migration 20261210100000_ledger_counter):
  // a deletion or a truncate lowers it, so the next append still sees the gap the COUNT(*) saw before.
  expect(triggers.rows.map((row) => row.name)).toEqual([
    'ledger_entry_check',
    'ledger_entry_counter_delete',
    'ledger_entry_counter_truncate',
    'ledger_entry_immutable',
    'ledger_entry_immutable_truncate',
  ]);

  const privileges = await app.query<{ privilege: string; granted: boolean }>(`
    SELECT p AS privilege, has_table_privilege('wartung_app', 'public.ledger_entry', p) AS granted
    FROM unnest($1::text[]) AS p`,
    [['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER', 'MAINTAIN']]);
  expect(Object.fromEntries(privileges.rows.map((row): [string, boolean] => [row.privilege, row.granted]))).toEqual({
    SELECT: true, INSERT: true, UPDATE: false, DELETE: false, TRUNCATE: false,
    REFERENCES: false, TRIGGER: false, MAINTAIN: false,
  });

  // The trigger refuses a wrong hash even for the owner of the table.
  await expect(owner.query(INSERT, ['1', 'f'.repeat(64), '0'.repeat(64), 'SESSION', '{}'])).rejects.toThrow(/hash does not match/);
  // It accepts exactly the entries whose hash was computed outside.
  await owner.query(INSERT, ['1', FIRST_HASH, '0'.repeat(64), 'SESSION', '{}']);
  await owner.query(INSERT, ['2', SECOND_HASH, FIRST_HASH, 'SESSION', '{"name":"Büro"}']);
  // The kind is part of the hashed text: the third entry is of the kind ADMIN and stays for the tests below.
  await owner.query(INSERT, ['3', THIRD_HASH, SECOND_HASH, 'ADMIN', '{}']);

  // Even the owner cannot change or remove entries while the triggers are on.
  for (const statement of ["UPDATE public.ledger_entry SET art = 'ADMIN'", 'DELETE FROM public.ledger_entry', 'TRUNCATE public.ledger_entry']) {
    await expect(owner.query(statement)).rejects.toThrow(/append-only/);
    // The application role is stopped earlier, by its privileges.
    expect(await sqlstate(app.query(statement))).toBe('42501');
  }
});

it('database_givesTheRolesNoFurtherRights', async () => {
  const roles = await owner.query<{
    rolname: string; rolsuper: boolean; rolcreaterole: boolean; rolcreatedb: boolean; rolcanlogin: boolean; rolbypassrls: boolean;
  }>(`
    SELECT rolname, rolsuper, rolcreaterole, rolcreatedb, rolcanlogin, rolbypassrls FROM pg_roles
    WHERE rolname = ANY($1::text[])`, [['wartung_app', 'wartung_owner']]);
  expect(Object.fromEntries(roles.rows.map((row): [string, unknown] => [row.rolname, {
    superuser: row.rolsuper, createRole: row.rolcreaterole, createDatabase: row.rolcreatedb,
    login: row.rolcanlogin, bypassRls: row.rolbypassrls,
  }]))).toEqual({ wartung_app: NO_FURTHER_RIGHTS, wartung_owner: NO_FURTHER_RIGHTS });

  // The application role creates nothing: neither in the public schema of this database, nor a schema in it.
  const create = await app.query<{ inPublicSchema: boolean; inDatabase: boolean }>(`
    SELECT has_schema_privilege('wartung_app', 'public', 'CREATE') AS "inPublicSchema",
           has_database_privilege('wartung_app', current_database(), 'CREATE') AS "inDatabase"`);
  expect(create.rows[0]).toEqual({ inPublicSchema: false, inDatabase: false });
});

it('database_fixesTheSearchPathOfTheTriggerFunction', async () => {
  // pg_temp comes last: a temporary table named ledger_entry cannot stand in for the ledger.
  const functions = await owner.query<{ proconfig: string[] | null }>(
    "SELECT proconfig FROM pg_proc WHERE proname = 'ledger_entry_check'");
  expect(functions.rows[0].proconfig).toContain('search_path=pg_catalog, public, pg_temp');
});

it('database_refusesTemporaryTablesToTheApplication', async () => {
  // A temporary table named ledger_entry let the trigger read a forged head: the role has no TEMP.
  expect(await sqlstate(app.query('CREATE TEMP TABLE ledger_entry (seq bigint, hash text)'))).toBe('42501');
});

it('hardenSql_holdsTheFourStatementsOfEveryRollout', () => {
  // Comments out: the statements as psql hands them to the database, the placeholder for the name of
  // the database included.
  const statements = readFileSync(new URL('../../db/harden.sql', import.meta.url), 'utf8')
    .split('\n').filter((line) => !line.startsWith('--')).join('\n')
    .split(';').map((statement) => statement.trim()).filter(Boolean);
  expect(statements).toEqual([
    'REVOKE ALL ON DATABASE :"database" FROM PUBLIC',
    'GRANT CONNECT, TEMP ON DATABASE :"database" TO wartung_owner',
    'GRANT CONNECT ON DATABASE :"database" TO wartung_app',
    'REVOKE CREATE ON SCHEMA public FROM PUBLIC',
  ]);
});

it('database_hasThePrivilegesOfHardenSql', async () => {
  // What db/harden.sql leaves on every installation: PUBLIC nothing on the database, the owner
  // connect and temporary tables, the application connect and nothing more.
  const privileges = await owner.query<{ name: string; connect: boolean; temp: boolean }>(`
    SELECT name,
           has_database_privilege(name, current_database(), 'CONNECT') AS connect,
           has_database_privilege(name, current_database(), 'TEMP') AS temp
    FROM unnest($1::text[]) AS name`, [['public', 'wartung_app', 'wartung_owner']]);
  expect(Object.fromEntries(privileges.rows.map((row): [string, unknown] => [row.name, {
    connect: row.connect, temp: row.temp,
  }]))).toEqual({
    public: { connect: false, temp: false },
    wartung_app: { connect: true, temp: false },
    wartung_owner: { connect: true, temp: true },
  });
  const schema = await owner.query<{ create: boolean }>(`SELECT has_schema_privilege('public', 'public', 'CREATE') AS create`);
  expect(schema.rows[0].create).toBe(false);
});

// The newest entry, as the trigger reads it.
const head = async () => (await owner.query<{ seq: string; hash: string }>(
  'SELECT seq, hash FROM public.ledger_entry ORDER BY seq DESC LIMIT 1')).rows[0];
const sha256 = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex');

// Two rows for one statement that continue the chain one after the other; the caller may change [5].
const twoRows = (seq: bigint, prev: string): string[] => {
  const first = sha256(`${seq}\n${prev}\nSESSION\n{}`);
  return [seq.toString(), first, prev, 'SESSION', '{}', (seq + 1n).toString(), sha256(`${seq + 1n}\n${first}\nSESSION\n{}`), first];
};
const TWO_ROWS = 'INSERT INTO public.ledger_entry (seq, hash, hash_vorgaenger, art, nutzlast_canonical) VALUES ($1, $2, $3, $4, $5), ($6, $7, $8, $4, $5)';

it('database_refusesSeveralRowsWhenOneDoesNotFollow', async () => {
  // The trigger sees the earlier rows of its own statement: the second row is checked against the
  // first, and the statement fails as a whole, the valid first row included.
  const before = await head();
  const seq = BigInt(before.seq) + 1n;
  const rows = twoRows(seq, before.hash);
  rows[5] = (seq + 2n).toString();
  await expect(owner.query(TWO_ROWS, rows)).rejects.toThrow(`seq ${seq + 2n} does not follow the head ${seq}`);
  expect((await head()).seq).toBe(before.seq);
});

it('database_acceptsSeveralRowsThatContinueOneAnother', async () => {
  // Rows that continue one another pass together: the trigger checks every row, it does not refuse
  // several rows as such. The application still appends one entry per statement.
  const before = await head();
  await owner.query(TWO_ROWS, twoRows(BigInt(before.seq) + 1n, before.hash));
  expect(BigInt((await head()).seq)).toBe(BigInt(before.seq) + 2n);
});

it('testdb_redactsThePasswordsFromEveryFieldOfAnError', () => {
  const secret = 'value-that-must-not-appear';
  const error = Object.assign(new Error(`password ${secret} rejected`), {
    code: '28P01', stack: `Error: password ${secret} rejected`, detail: `role "x", password ${secret}`, hint: `try ${secret}`,
  });
  const clean = redact(error, [secret]) as typeof error;
  // A failed statement quotes its text, PostgreSQL adds detail and hint; vitest prints the stack.
  expect([clean.message, clean.stack, clean.detail, clean.hint].join('\n')).not.toContain(secret);
  expect(clean.code).toBe('28P01');
});
