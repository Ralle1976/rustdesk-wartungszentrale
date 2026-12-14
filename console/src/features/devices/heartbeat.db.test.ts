import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client, type Pool } from 'pg';
import samples from '../../../tests/fixtures/stage-1-samples.json';
import { addressTag } from '../../lib/addressTag';
import { startTestDb, type TestDb } from '../../../tests/db/testdb';
import { resetLedger } from '../../../tests/db/helpers';
import { FileAnchors } from '../ledger/anchors';
import { createAnchor, verifyLedger } from '../ledger/ledger';
import { listAdminDevices } from '../admin/devices';
import { exportDevices } from './deviceExport';
import { EMPTY_DEVICE_FILTER } from './deviceList';
import type { SignedIn } from '../auth/sessions';
import type { PrismaClient } from '../../generated/prisma/client';

// The contract of the address change of the heartbeat (wave 6, AT-W6-35 a-e) and the address change the metric of
// the device list counts (AT-W6-30): both on the real report path of the routes, on the database of the tests.
type Endpoint = 'heartbeat' | 'sysinfo' | 'conn';
type Entry = { art: string; nutzlast: {
  type: string; event: string; reported: Record<string, unknown>; observed: Record<string, unknown>;
} };
const PATHS: Record<Endpoint, string> = { heartbeat: '/api/heartbeat', sysinfo: '/api/sysinfo', conn: '/api/audit/conn' };
const KEY = 'schluessel-der-vertragstests-mit-32-zeichen';
const HERE = '203.0.113.10';
const THERE = '198.51.100.7';
const TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const HOUR = /^\d{4}-\d{2}-\d{2}T\d{2}$/;
const UUID = samples.audit_new.uuid;

let db!: TestDb;
let owner!: Client;
let pool!: Pool;
let prisma!: PrismaClient;
let anchors!: FileAnchors;
let dir!: string;
let post!: Record<Endpoint, (request: Request) => Promise<Response>>;

beforeAll(async () => {
  db = await startTestDb();
  owner = new Client({ connectionString: db.ownerUrl });
  await owner.connect();
  dir = await mkdtemp(join(tmpdir(), 'wartungszentrale-heartbeat-'));
  anchors = new FileAnchors(join(dir, 'ankers.jsonl'));
  // The set of the process is made at the first call (api.ts): the variables stand before that.
  process.env.APP_DATABASE_URL = db.appUrl;
  process.env.DEVICE_ZONES = 'wartung.test=kunden,intern.test=intern';
  process.env.ADDRESS_TAG_KEY = KEY;
  process.env.ANCHOR_FILE = anchors.path;
  ({ pool } = await import('../../lib/db'));
  // The store as the rollout leaves it: the first anchor on the empty chain, right after the migration. Without it
  // nothing is appended to a chain that has entries (stage 2A).
  await anchors.append(await createAnchor(pool, anchors));
  prisma = (await import('../../lib/prisma')).prisma;
  post = {
    heartbeat: (await import('../../app/api/heartbeat/route')).POST,
    sysinfo: (await import('../../app/api/sysinfo/route')).POST,
    conn: (await import('../../app/api/audit/conn/route')).POST,
  };
});

afterAll(async () => {
  await prisma.$disconnect();
  await Promise.all([owner?.end(), pool?.end()]);
  await db?.stop();
  await rm(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  // Back to an empty chain and empty devices, whatever a test left behind. The internal tenant of the migration stays.
  await resetLedger(owner);
  await owner.query('TRUNCATE device');
  await owner.query("DELETE FROM tenant WHERE kind = 'customer'");
  vi.spyOn(console, 'info').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

// A message as the client sends it: JSON, without a login, from the address Traefik would report. The host header
// names the zone; it is set because a Request of this runtime has none on its own.
const send = (endpoint: Endpoint, message: unknown, headers: Record<string, string> = {}) =>
  post[endpoint](new Request(`https://wartung.test${PATHS[endpoint]}`, {
    method: 'POST', headers: { host: 'wartung.test', 'content-type': 'application/json', 'x-real-ip': HERE, ...headers }, body: JSON.stringify(message),
  }));
const tag = (address: string) => addressTag(KEY, address);
const ledger = async (): Promise<Entry[]> =>
  (await pool.query<Entry>('SELECT art, nutzlast FROM public.ledger_entry ORDER BY seq')).rows;
// The context of the console side, with the anchor file the device side of this file already works on.
const consoleContext = () => ({ prisma, pool, anchors });
// A reading SignedIn of the console as the export needs it; these tests say nothing about sessions.
const me = (role: string): SignedIn =>
  ({ personId: 'test-person', name: 'Anna Beispiel', role, sessionId: 'test-session', verifiedAt: new Date() });

// Registers the device of the samples from HERE and gives it a state and a customer, the way device assign does it
// later without its ledger entry: these tests are about the change the device reports afterwards.
async function sessionDevice(state: 'active' | 'disabled' = 'active'): Promise<void> {
  await send('heartbeat', samples.heartbeat_with_session);
  await pool.query("INSERT INTO tenant (kind, name, contract_status) VALUES ('customer', 'Müller GmbH', 'active')");
  await pool.query(
    `UPDATE device SET state = $1, tenant_id = (SELECT id FROM tenant WHERE kind = 'customer') WHERE rustdesk_id = '234567890'`, [state]);
}

// The change: the heartbeat of the assigned device from an address it has not been seen at.
const change = () => send('heartbeat', samples.heartbeat_with_session, { 'x-real-ip': THERE });
const rowOf = async () =>
  (await pool.query('SELECT state, address_tag_last FROM device')).rows[0] as
    { state: string; address_tag_last: string | null };

describe('the address change of the heartbeat', () => {
  it('contract_aHeartbeatEntriesTheChangeBeforeTheRowKeepsIt', async () => { // AT-W6-35 a
    await sessionDevice();
    const response = await change();
    expect([response.status, await response.json()]).toEqual([200, {}]);
    const rows = await ledger();
    expect(rows).toHaveLength(1);
    expect(rows[0].art).toBe('SESSION');
    expect(rows[0].nutzlast.type).toBe('heartbeat');
    expect(rows[0].nutzlast.event.startsWith(`address_changed:234567890:${UUID}:kunden:`)).toBe(true);
    expect(rows[0].nutzlast.event.slice(-13)).toMatch(HOUR);
    expect(rows[0].nutzlast.reported).toEqual({ id: '234567890', uuid: UUID });
    expect(Object.keys(rows[0].nutzlast).sort()).toEqual(['event', 'observed', 'reported', 'type']);
    expect(rows[0].nutzlast.observed).toEqual({
      zone: 'kunden', device_state: 'active', received_at: expect.stringMatching(TIME),
      address_tag: tag(THERE), address_changed: true,
    });
    // The chain holds the tag, never the address the heartbeat came from (design, section 6).
    expect(JSON.stringify(rows[0].nutzlast)).not.toContain(THERE);
    // The row follows the entry with the tag this heartbeat saw (wave 6, E6: entry first, row after).
    expect(await rowOf()).toEqual({ state: 'active', address_tag_last: tag(THERE) });
    expect(await verifyLedger(pool)).toEqual({ ok: true, checked: 1 });
  });

  it('contract_theRowKeepsItsOldTagWhenTheChainTakesNothing', async () => { // AT-W6-35 b
    await sessionDevice();
    // A damaged last line is a damaged file: the source fails and the append stands (anchors.ts). The chain takes
    // nothing, so the row keeps its old tag, the metric stays empty, and the next heartbeat reports the change again.
    const good = await readFile(anchors.path, 'utf8');
    await writeFile(anchors.path, `${good}{broken\n`);
    const failed = await change();
    expect([failed.status, await failed.json()]).toEqual([200, {}]);
    expect(await ledger()).toEqual([]);
    expect(await rowOf()).toEqual({ state: 'active', address_tag_last: tag(HERE) });
    // The source answers again: the first heartbeat after it carries the change into the chain, the row follows.
    await writeFile(anchors.path, good);
    const retry = await change();
    expect([retry.status, await retry.json()]).toEqual([200, {}]);
    expect((await ledger()).map((row) => row.nutzlast.type)).toEqual(['heartbeat']);
    expect(await rowOf()).toEqual({ state: 'active', address_tag_last: tag(THERE) });
    expect(await verifyLedger(pool)).toEqual({ ok: true, checked: 1 });
  });

  it('contract_aSecondChangeOfTheSameHourStaysWithoutAnEntry', async () => { // AT-W6-35 c
    await sessionDevice();
    await change(); // the entry of the hour: its tag is the tag of the row from now on
    await send('heartbeat', samples.heartbeat_with_session, { 'x-real-ip': '203.0.113.11' });
    expect(await ledger()).toHaveLength(1);
    // The row keeps the tag of the first entered change; a new hour makes the next tag follow.
    expect(await rowOf()).toEqual({ state: 'active', address_tag_last: tag(THERE) });
  });

  it('contract_aChangeOfAWaitingDeviceGetsNoEntryAndItsFirstTagNeedsNone', async () => { // AT-W6-35 d
    await send('heartbeat', samples.heartbeat_with_session); // registers the device, pending, from HERE
    expect(await rowOf()).toEqual({ state: 'pending', address_tag_last: tag(HERE) });
    expect(await ledger()).toEqual([]);
    // A change of a waiting device: no entry, and the held-back tag waits like the device waits.
    await change();
    expect(await ledger()).toEqual([]);
    expect(await rowOf()).toEqual({ state: 'pending', address_tag_last: tag(HERE) });
  });

  it('contract_heartbeatsOfTheSameChangeAgreeOnOneEntry', async () => { // AT-W6-35 e
    await sessionDevice();
    const [first, second] = await Promise.all([change(), change()]);
    expect([first.status, second.status]).toEqual([200, 200]);
    expect(await ledger()).toHaveLength(1);
    expect(await rowOf()).toEqual({ state: 'active', address_tag_last: tag(THERE) });
  });

  it('contract_theInventoryLeavesTheChangeOfTheAddressToTheHeartbeat', async () => {
    await sessionDevice();
    // The device moved and was started again: the client sends its inventory before its first heartbeat, from the
    // new address. The inventory writes no entry, so it may not take the change from the heartbeat.
    const response = await send('sysinfo', { ...samples.sysinfo, id: '234567890', uuid: UUID }, { 'x-real-ip': THERE });
    expect([response.status, await response.text()]).toEqual([200, 'SYSINFO_UPDATED']);
    expect(await ledger()).toEqual([]);
    expect(await rowOf()).toEqual({ state: 'active', address_tag_last: tag(HERE) });
    // The heartbeat from the same address enters the change, as it does without the inventory in between.
    await change();
    const rows = await ledger();
    expect(rows).toHaveLength(1);
    expect(rows[0].nutzlast.type).toBe('heartbeat');
    expect(rows[0].nutzlast.event.startsWith(`address_changed:234567890:${UUID}:kunden:`)).toBe(true);
    expect(await rowOf()).toEqual({ state: 'active', address_tag_last: tag(THERE) });
  });
});

describe('the address change on the list', () => {
  it('contract_theAddressChangeCountsForTheDeviceItsReportNamed', async () => { // AT-W6-30
    await sessionDevice();
    // One real report, no fabricated entry: the change reaches the chain the way a client sends it, and the
    // metric of the list reads the identity triple of that report (wave 6, E6).
    await send('conn', samples.audit_new, { 'x-real-ip': THERE });
    const dashboard = await listAdminDevices({ prisma, pool });
    expect(dashboard.summary.addressAlarms).toBe(1);
    expect(dashboard.devices.map((device) => [device.rustdeskId, device.addressChanged])).toEqual([['234567890', true]]);
    expect(dashboard.devices[0].addressTagLast).toBe(tag(THERE));
    const exported = await exportDevices({ prisma, pool, anchors }, me('owner'), EMPTY_DEVICE_FILTER, 'csv');
    // The column of the address change is the last one; the row of the changed device ends with it.
    const row = exported.body.slice(1).split('\r\n')[1] ?? '';
    expect(row.endsWith(',ja')).toBe(true);
    // The export entry follows the report under its own kind; the chain verifies.
    await expect(verifyLedger(pool)).resolves.toMatchObject({ ok: true });
  });
});
