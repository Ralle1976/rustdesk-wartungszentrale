import { afterAll, beforeAll, expect, it } from 'vitest';
import { Client } from 'pg';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../src/generated/prisma/client';
import { sqlstate } from './helpers';
import { startTestDb, type TestDb } from './testdb';

let db!: TestDb;
let app!: Client;
let prisma!: PrismaClient;
let client!: PrismaClient;

beforeAll(async () => {
  db = await startTestDb();
  app = new Client({ connectionString: db.appUrl });
  prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: db.appUrl }) });
  // The client of the process as the application loads it, with the address of this database in the environment.
  process.env.APP_DATABASE_URL = db.appUrl;
  client = (await import('../../src/lib/prisma')).prisma;
  await app.connect();
});

afterAll(async () => {
  await Promise.all([prisma?.$disconnect(), client?.$disconnect()]);
  await app?.end();
  await db?.stop();
});

type DeviceRow = [id: string, uuid: string, zone: string, state: string];
const insertDevices = (...rows: DeviceRow[]) => app.query(
  `INSERT INTO device (rustdesk_id, device_uuid, zone, state, first_seen_at) VALUES ${rows.map((row) => `('${row.join("', '")}', now())`).join(', ')}`);

it('models_tablesAndColumnsAsPlanned', async () => {
  const columns = await app.query<{ column: string }>(`
    SELECT table_name || '.' || column_name AS column
    FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name IN ('tenant', 'device', 'device_group')
    ORDER BY table_name, ordinal_position`);
  // Ordered by table name: device before device_group before tenant.
  expect(columns.rows.map((row) => row.column)).toEqual([
    'device.id', 'device.rustdesk_id', 'device.device_uuid', 'device.zone', 'device.state', 'device.tenant_id',
    'device.device_type', 'device.consent_mode', 'device.client_version', 'device.hostname', 'device.os',
    'device.cpu', 'device.memory', 'device.username', 'device.first_seen_at', 'device.last_seen_at',
    'device.address_tag_last', 'device.alias', 'device.notes', 'device.group_id', 'device.management_mode',
    'device_group.id', 'device_group.tenant_id', 'device_group.parent_id', 'device_group.name', 'device_group.sort_order', 'device_group.created_at',
    'tenant.id', 'tenant.kind', 'tenant.name', 'tenant.contract_status',
  ]);
  const types = await app.query<{ column: string; data_type: string }>(`
    SELECT table_name || '.' || column_name AS column, data_type
    FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name IN ('tenant', 'device')
      AND column_name IN ('id', 'tenant_id', 'first_seen_at', 'last_seen_at')
    ORDER BY 1`);
  expect(types.rows).toEqual([
    { column: 'device.first_seen_at', data_type: 'timestamp with time zone' },
    { column: 'device.id', data_type: 'uuid' },
    { column: 'device.last_seen_at', data_type: 'timestamp with time zone' },
    { column: 'device.tenant_id', data_type: 'uuid' },
    { column: 'tenant.id', data_type: 'uuid' },
  ]);
  const encoding = await app.query<{ encoding: string }>(
    'SELECT pg_encoding_to_char(encoding) AS encoding FROM pg_database WHERE datname = current_database()');
  expect(encoding.rows[0].encoding).toBe('UTF8');
});

it('models_seedsExactlyOneInternalCustomer', async () => {
  const { rows } = await app.query<{ kind: string; name: string; contract_status: string }>(
    'SELECT kind, name, contract_status FROM tenant');
  expect(rows).toEqual([{ kind: 'internal', name: 'Intern', contract_status: 'active' }]);
  // The owner's own devices have exactly one tenant.
  expect(await sqlstate(app.query("INSERT INTO tenant (kind, name, contract_status) VALUES ('internal', 'Noch eins', 'active')"))).toBe('23505');
});

it('models_databaseRefusesWhatBreaksTheRules', async () => {
  expect(await sqlstate(app.query("INSERT INTO tenant (kind, name, contract_status) VALUES ('customer', 'A', 'active'), ('customer', 'B', 'active')"))).toBe('00000');
  expect(await sqlstate(app.query("INSERT INTO tenant (kind, name, contract_status) VALUES ('customer', '', 'active')"))).toBe('23514');
  expect(await sqlstate(app.query("INSERT INTO tenant (kind, name, contract_status) VALUES ('guest', 'C', 'active')"))).toBe('23514');

  expect(await sqlstate(insertDevices(['998877665', 'dXVpZA', 'kunden', 'pending']))).toBe('00000');
  expect(await sqlstate(insertDevices(['998877665', 'dXVpZA', 'kunden', 'pending']))).toBe('23505');
  expect(await sqlstate(insertDevices(['998877665', 'dXVpZA', 'kunden', 'lost']))).toBe('23514');
  expect(await sqlstate(insertDevices(['998877665', 'dXVpZA', 'dmz', 'pending']))).toBe('23514');
  // A known ID with another UUID is another device, and the same pair in another zone as well.
  expect(await sqlstate(insertDevices(['998877665', 'dXVpZg', 'kunden', 'pending']))).toBe('00000');
  expect(await sqlstate(insertDevices(['998877665', 'dXVpZA', 'intern', 'pending']))).toBe('00000');
  // The form of the identity: digits only, Base64 characters only.
  for (const [id, uuid] of [['abc', 'dXVpZA'], ['998877665', 'mit Leerzeichen'], ['998877665', 'ü']]) {
    expect(await sqlstate(insertDevices([id, uuid, 'kunden', 'pending']))).toBe('23514');
  }
  // Too long for the column is refused as well; which of the two rules refuses first is not part of the plan.
  expect(await sqlstate(insertDevices(['1'.repeat(21), 'dXVpZA', 'kunden', 'pending']))).not.toBe('00000');
  expect(await sqlstate(insertDevices(['998877665', 'A'.repeat(201), 'kunden', 'pending']))).not.toBe('00000');
  expect(await sqlstate(app.query("UPDATE device SET tenant_id = gen_random_uuid() WHERE device_uuid = 'dXVpZA'"))).toBe('23503');
});

it('models_applicationRoleReadsAndWritesButNeverDeletes', async () => {
  const privileges = await app.query<{ object: string; privilege: string; granted: boolean }>(`
    SELECT o AS object, p AS privilege, has_table_privilege('wartung_app', o, p) AS granted
    FROM unnest($1::text[]) AS o CROSS JOIN unnest($2::text[]) AS p`,
  [['tenant', 'device'], ['SELECT', 'INSERT', 'UPDATE', 'DELETE']]);
  expect(Object.fromEntries(privileges.rows.map((row): [string, boolean] => [`${row.object}:${row.privilege}`, row.granted]))).toEqual({
    'tenant:SELECT': true, 'tenant:INSERT': true, 'tenant:UPDATE': true, 'tenant:DELETE': false,
    'device:SELECT': true, 'device:INSERT': true, 'device:UPDATE': true, 'device:DELETE': false,
  });
  expect(await sqlstate(app.query('DELETE FROM tenant'))).toBe('42501');
});

it('models_roundTripThroughPrisma', async () => {
  const tenant = await prisma.tenant.create({ data: { kind: 'customer', name: 'Müller GmbH', contract_status: 'active' } });
  const key = { rustdesk_id: '123456789', device_uuid: 'MDAwMDAwMDAtMDAwMC00MDAwLTgwMDAtMDAwMDAwMDAwMDAx', zone: 'kunden' };
  const firstSeenAt = new Date('2026-11-25T12:00:00.000Z');
  const created = await prisma.device.create({ data: { ...key, state: 'pending', first_seen_at: firstSeenAt } });
  expect(created).toMatchObject({ ...key, state: 'pending', tenant_id: null, last_seen_at: null, client_version: null, address_tag_last: null });
  expect(created.first_seen_at).toEqual(firstSeenAt);
  await prisma.device.update({ where: { id: created.id }, data: { tenant_id: tenant.id, state: 'active', address_tag_last: '0123456789abcdef' } });
  const found = await prisma.device.findUnique({ where: { rustdesk_id_device_uuid_zone: key }, include: { tenant: true } });
  expect(found).toMatchObject({
    id: created.id, state: 'active', tenant: { name: 'Müller GmbH', kind: 'customer' }, address_tag_last: '0123456789abcdef',
  });
  await expect(prisma.device.delete({ where: { id: created.id } })).rejects.toThrow();
});

it('models_clientOfTheProcessKeepsTheLimitsOfThePool', async () => {
  // The client of the models is a pool of its own. A statement or an open transaction that lasts longer than thirty
  // seconds is ended by the server there as well, and a stuck query gives its connection back.
  const limits = await client.$queryRaw<{ statement_timeout: string; idle_in_transaction_session_timeout: string; application_name: string }[]>`
    SELECT current_setting('statement_timeout') AS statement_timeout,
           current_setting('idle_in_transaction_session_timeout') AS idle_in_transaction_session_timeout,
           (SELECT application_name FROM pg_stat_activity WHERE pid = pg_backend_pid()) AS application_name`;
  expect(limits).toEqual([{ statement_timeout: '30s', idle_in_transaction_session_timeout: '30s', application_name: 'wartungszentrale' }]);
});
