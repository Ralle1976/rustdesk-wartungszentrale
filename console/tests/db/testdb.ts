import EmbeddedPostgres from 'embedded-postgres';
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { Client, Pool } from 'pg';

export const PORT = 54329;
const DATABASE = 'wartung_test';
const ROOT = fileURLToPath(new URL('../../', import.meta.url));

export type TestDb = { ownerUrl: string; appUrl: string; checkpoint(): Promise<void>; stop(): Promise<void> };

// A new value for every run; hex is safe in a connection URL and in SQL.
const throwawayPassword = () => randomBytes(16).toString('hex');
const sqlLiteral = (value: string) => `'${value.replaceAll("'", "''")}'`;

// A failed statement quotes the text it failed on, and a child process reports the address it was
// given, password included. Vitest prints the message of a failed test: the passwords go out first.
export function redact(error: unknown, secrets: string[]): unknown {
  if (!(error instanceof Error)) return error;
  const clean = (text: string) => secrets.reduce((result, secret) => result.replaceAll(secret, '***'), text);
  error.message = clean(error.message);
  // The error of a child process carries its output in extra fields; a database error quotes the
  // statement in detail and hint, and vitest prints the stack.
  const fields = error as Error & Record<string, unknown>;
  for (const field of ['stack', 'detail', 'hint', 'stdout', 'stderr']) {
    if (typeof fields[field] === 'string') fields[field] = clean(fields[field] as string);
  }
  return error;
}

const connectionUrl = (user: string, password: string) =>
  `postgresql://${user}:${password}@127.0.0.1:${PORT}/${DATABASE}`;

// Every pool of a test file comes from here: a pool has ended before its last clients are closed, and
// the cluster stop that follows ends every open session on Linux, each telling its client so.
export function testPool(connectionString: string, max?: number): Pool {
  const pool = new Pool({ connectionString, max });
  pool.on('error', (error) => {
    // Only the pool on its way down expects this. Anywhere else the session ended for a reason to see.
    if (!pool.ending) throw error;
  });
  return pool;
}

// db/roles.sql leaves both passwords to whoever runs it.
function rolesSql(ownerPassword: string, appPassword: string): string {
  return readFileSync(join(ROOT, 'db', 'roles.sql'), 'utf8')
    .replaceAll(":'owner_password'", sqlLiteral(ownerPassword))
    .replaceAll(":'app_password'", sqlLiteral(appPassword));
}

// db/harden.sql leaves the database name to whoever runs it; psql's :"database" is the name in quotes.
function hardenSql(database: string): string {
  return readFileSync(join(ROOT, 'db', 'harden.sql'), 'utf8').replaceAll(':"database"', `"${database}"`);
}

// The same call as in a rollout, signed in as the owner of the tables.
async function applyMigrations(ownerUrl: string, secrets: string[]): Promise<void> {
  try {
    await promisify(execFile)(
      process.execPath,
      [join(ROOT, 'node_modules', 'prisma', 'build', 'index.js'), 'migrate', 'deploy'],
      { cwd: ROOT, env: { ...process.env, MIGRATION_DATABASE_URL: ownerUrl, CHECKPOINT_DISABLE: '1' }, windowsHide: true },
    );
  } catch (error) {
    // The error of the child process carries its output, and Prisma names the address it used.
    throw redact(error, secrets);
  }
}

// One cluster per test file, thrown away with its data directory when the file is done.
export async function startTestDb(): Promise<TestDb> {
  const superuserPassword = throwawayPassword();
  const ownerPassword = throwawayPassword();
  const appPassword = throwawayPassword();
  const secrets = [superuserPassword, ownerPassword, appPassword];
  const log: string[] = [];
  const dataDir = mkdtempSync(join(tmpdir(), 'wartungszentrale-pg-'));
  const pg = new EmbeddedPostgres({
    databaseDir: dataDir,
    port: PORT,
    user: 'postgres',
    password: superuserPassword,
    authMethod: 'scram-sha-256',
    persistent: false,
    // The same locale and encoding on every machine; the hash in the trigger is computed over UTF-8.
    initdbFlags: ['--no-locale', '--encoding=UTF8'],
    onLog: (message) => log.push(message),
    onError: (error) => log.push(String(error)),
  });
  let started = false;
  // Stops the server and removes its directory, also after a failed start. A cluster left behind
  // keeps the port, and every later test file would then fail with a misleading message.
  const stop = async () => {
    // After a failed start the server process is already gone and stop() would wait for it forever.
    // The race ends the wait in case a server survives its stop.
    if (started) {
      // The timer is cleared afterwards, otherwise it keeps the test process alive for its whole wait.
      let timer: NodeJS.Timeout | undefined;
      const wait = new Promise((resolve) => {
        timer = setTimeout(resolve, 10_000);
      });
      await Promise.race([pg.stop(), wait]).catch(() => undefined).finally(() => clearTimeout(timer));
    }
    try {
      rmSync(dataDir, { recursive: true, force: true });
    } catch {
      // Windows may still hold a file of the stopped server: the directory stays in the temp folder.
    }
  };
  const superuserSettings = { host: '127.0.0.1', port: PORT, user: 'postgres', password: superuserPassword };
  let superuser = new Client({ ...superuserSettings, database: 'postgres' });
  try {
    await pg.initialise();
    // start() rejects without a reason when the process dies, for example because the port is taken.
    await pg.start().catch(() => {
      throw new Error(`embedded-postgres did not start on port ${PORT}. Log:\n${log.join('')}`);
    });
    started = true;
    await superuser.connect();
    await superuser.query(rolesSql(ownerPassword, appPassword));
    // The owner of the database may create in its public schema, pgcrypto included.
    await superuser.query(`CREATE DATABASE ${DATABASE} OWNER wartung_owner`);
    // The privileges live in the new database, so the superuser continues there.
    await superuser.end();
    superuser = new Client({ ...superuserSettings, database: DATABASE });
    await superuser.connect();
    // The same statements as in a rollout, from the same file.
    await superuser.query(hardenSql(DATABASE));
    const ownerUrl = connectionUrl('wartung_owner', ownerPassword);
    await applyMigrations(ownerUrl, secrets);
    await superuser.end();
    const checkpoint = async () => {
      const admin = new Client({ ...superuserSettings, database: DATABASE });
      await admin.connect();
      try {
        await admin.query('CHECKPOINT');
      } finally {
        await admin.end();
      }
    };
    return { ownerUrl, appUrl: connectionUrl('wartung_app', appPassword), checkpoint, stop };
  } catch (error) {
    await superuser.end().catch(() => undefined);
    await stop();
    // A failed statement quotes the role with its password.
    throw redact(error, secrets);
  }
}
