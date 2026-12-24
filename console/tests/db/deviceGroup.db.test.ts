import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client } from 'pg';
import { sqlstate } from './helpers';
import { startTestDb, type TestDb } from './testdb';

let db!: TestDb;
let app!: Client;

beforeAll(async () => {
  db = await startTestDb();
  app = new Client({ connectionString: db.appUrl });
  await app.connect();
});

afterAll(async () => {
  await app?.end();
  await db?.stop();
});

const insertTenant = (kind = 'customer', name = 'Musterbau', contract = 'active') =>
  app.query(`INSERT INTO tenant (kind, name, contract_status) VALUES ('${kind}', '${name}', '${contract}') RETURNING id`);

const insertDevice = (id: string, rustdeskId: string, uuid: string, zone: string, state: string, tenantId?: string) => {
  const cols = tenantId ? 'id, rustdesk_id, device_uuid, zone, state, tenant_id, first_seen_at' : 'id, rustdesk_id, device_uuid, zone, state, first_seen_at';
  const vals = tenantId
    ? `'${id}', '${rustdeskId}', '${uuid}', '${zone}', '${state}', '${tenantId}', now()`
    : `'${id}', '${rustdeskId}', '${uuid}', '${zone}', '${state}', now()`;
  return app.query(`INSERT INTO device (${cols}) VALUES (${vals})`);
};

describe('device_group', () => {
  it('creates the table with all columns and constraints', async () => {
    const columns = await app.query<{ column: string; data_type: string; is_nullable: string }>(`
      SELECT column_name AS column, data_type, is_nullable
      FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'device_group'
      ORDER BY ordinal_position`);
    expect(columns.rows.map((r) => `${r.column}:${r.data_type}:${r.is_nullable}`)).toEqual([
      'id:uuid:NO',
      'tenant_id:uuid:NO',
      'parent_id:uuid:YES',
      'name:character varying:NO',
      'sort_order:integer:NO',
      'created_at:timestamp with time zone:NO',
    ]);

    const indexes = await app.query<{ name: string }>(`
      SELECT indexname AS name FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'device_group' ORDER BY indexname`);
    expect(indexes.rows.map((r) => r.name)).toContain('device_group_tenant_id_idx');

    const uniques = await app.query<{ name: string }>(`
      SELECT conname AS name FROM pg_constraint WHERE conrelid = 'device_group'::regclass AND contype = 'u'`);
    expect(uniques.rows.map((r) => r.name)).toContain('device_group_tenant_id_name_key');

    const checks = await app.query<{ name: string }>(`
      SELECT conname AS name FROM pg_constraint WHERE conrelid = 'device_group'::regclass AND contype = 'c'`);
    expect(checks.rows.map((r) => r.name)).toContain('device_group_name_check');
  });

  it('enforces unique (tenant_id, name)', async () => {
    const { rows } = await insertTenant('customer', 'Musterbau');
    const tenantId = rows[0].id;
    expect(await sqlstate(app.query(`INSERT INTO device_group (tenant_id, name, sort_order) VALUES ('${tenantId}', 'Büro', 0)`))).toBe('00000');
    expect(await sqlstate(app.query(`INSERT INTO device_group (tenant_id, name, sort_order) VALUES ('${tenantId}', 'Büro', 1)`))).toBe('23505');
    // Gleicher Name bei anderem Mandanten ist erlaubt.
    const { rows: rows2 } = await insertTenant('customer', 'Anderer');
    expect(await sqlstate(app.query(`INSERT INTO device_group (tenant_id, name, sort_order) VALUES ('${rows2[0].id}', 'Büro', 0)`))).toBe('00000');
  });

  it('rejects empty names', async () => {
    const { rows } = await insertTenant();
    expect(await sqlstate(app.query(`INSERT INTO device_group (tenant_id, name) VALUES ('${rows[0].id}', '')`))).toBe('23514');
  });

  it('supports nested groups with parent_id', async () => {
    const { rows } = await insertTenant();
    const tenantId = rows[0].id;
    expect(await sqlstate(app.query(`INSERT INTO device_group (tenant_id, name) VALUES ('${tenantId}', 'Eltern')`))).toBe('00000');
    const { rows: groups } = await app.query<{ id: string }>('SELECT id FROM device_group WHERE name = $1', ['Eltern']);
    expect(await sqlstate(app.query(`INSERT INTO device_group (tenant_id, parent_id, name) VALUES ('${tenantId}', '${groups[0].id}', 'Kind')`))).toBe('00000');
  });
});

describe('device meta columns', () => {
  it('has the new columns alias, notes, group_id, management_mode', async () => {
    const columns = await app.query<{ column: string; data_type: string }>(`
      SELECT column_name AS column, data_type
      FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'device'
        AND column_name IN ('alias', 'notes', 'group_id', 'management_mode')
      ORDER BY column_name`);
    expect(columns.rows.map((r) => `${r.column}:${r.data_type}`)).toEqual([
      'alias:character varying',
      'group_id:uuid',
      'management_mode:character varying',
      'notes:text',
    ]);
  });

  it('defaults management_mode to oss_only and enforces the CHECK', async () => {
    expect(await sqlstate(insertDevice('11111111-1111-4111-8111-111111111112', '234', 'uuid2', 'intern', 'pending'))).toBe('00000');
    const { rows } = await app.query<{ management_mode: string }>('SELECT management_mode FROM device WHERE id = $1', ['11111111-1111-4111-8111-111111111112']);
    expect(rows[0].management_mode).toBe('oss_only');
    expect(await sqlstate(app.query("UPDATE device SET management_mode = 'agent' WHERE id = '11111111-1111-4111-8111-111111111112'"))).toBe('00000');
    expect(await sqlstate(app.query("UPDATE device SET management_mode = 'managed_fork' WHERE id = '11111111-1111-4111-8111-111111111112'"))).toBe('00000');
  });

  it('sets group_id to NULL on group deletion (SET NULL)', async () => {
    const { rows: tenants } = await insertTenant('customer', 'Musterbau');
    const tenantId = tenants[0].id;
    expect(await sqlstate(app.query(`INSERT INTO device_group (tenant_id, name) VALUES ('${tenantId}', 'Büro')`))).toBe('00000');
    const { rows: groups } = await app.query<{ id: string }>("SELECT id FROM device_group WHERE name = 'Büro'");
    expect(await sqlstate(insertDevice('11111111-1111-4111-8111-111111111113', '345', 'uuid3', 'intern', 'pending', tenantId))).toBe('00000');
    await app.query(`UPDATE device SET group_id = '${groups[0].id}' WHERE id = '11111111-1111-4111-8111-111111111113'`);
    await app.query(`DELETE FROM device_group WHERE id = '${groups[0].id}'`);
    const { rows } = await app.query<{ group_id: string | null }>('SELECT group_id FROM device WHERE id = $1', ['11111111-1111-4111-8111-111111111113']);
    expect(rows[0].group_id).toBeNull();
  });

  it('grants the app role read on device_group', async () => {
    // Die App-Rolle muss die Gruppen lesen dürfen.
    expect(await sqlstate(app.query(`SET ROLE wartung_app; SELECT count(*) FROM device_group; RESET ROLE;`))).toBe('00000');
  });
});
