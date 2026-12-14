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
import type { PrismaClient } from '../../generated/prisma/client';

// The contract of the address change in a session report (connection, file, alarm), the one of the heartbeat as
// well (wave 6, E6; heartbeat.db.test.ts): the entry of a change stands first, the tag of the row after it. A
// device that is not active gets no entry, so its row keeps the tag and the change waits. On the real report path
// of the routes, on the database of the tests.

type Endpoint = 'heartbeat' | 'conn';
type Entry = { art: string; nutzlast: { type: string; observed: Record<string, unknown> } };
const PATHS: Record<Endpoint, string> = { heartbeat: '/api/heartbeat', conn: '/api/audit/conn' };
const KEY = 'schluessel-der-vertragstests-mit-32-zeichen';
const HERE = '203.0.113.10';
const THERE = '198.51.100.7';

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
  dir = await mkdtemp(join(tmpdir(), 'wartungszentrale-report-address-'));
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

// A message as the client sends it: JSON, without a login, from the address Traefik would report.
const send = (endpoint: Endpoint, message: unknown, headers: Record<string, string> = {}) =>
  post[endpoint](new Request(`https://wartung.test${PATHS[endpoint]}`, {
    method: 'POST', headers: { host: 'wartung.test', 'content-type': 'application/json', 'x-real-ip': HERE, ...headers }, body: JSON.stringify(message),
  }));
const tag = (address: string) => addressTag(KEY, address);
const ledger = async (): Promise<Entry[]> =>
  (await pool.query<Entry>('SELECT art, nutzlast FROM public.ledger_entry ORDER BY seq')).rows;
const observedOf = async () => (await ledger()).map((row) => row.nutzlast.observed);
const rowOf = async () =>
  (await pool.query('SELECT state, address_tag_last FROM device')).rows[0] as
    { state: string; address_tag_last: string | null };
// The report of a new connection from the address given.
const report = (address: string) => send('conn', samples.audit_new, { 'x-real-ip': address });
// Registers the device of the samples from HERE, pending.
const register = () => send('heartbeat', samples.heartbeat_with_session);

describe('the address change of a session report', () => {
  it('contract_aReportOfADeviceThatIsNotActiveGetsNoEntryAndLeavesTheTagToWait', async () => {
    await register();
    const waiting = await report(THERE);
    expect([waiting.status, await waiting.text()]).toEqual([200, '']);
    expect(await rowOf()).toEqual({ state: 'pending', address_tag_last: tag(HERE) });
    // The same report of a locked device: no entry either, and the tag waits as well.
    await pool.query("INSERT INTO tenant (kind, name, contract_status) VALUES ('customer', 'Müller GmbH', 'active')");
    await pool.query(
      `UPDATE device SET state = 'disabled', tenant_id = (SELECT id FROM tenant WHERE kind = 'customer') WHERE rustdesk_id = '234567890'`);
    const locked = await report(THERE);
    expect([locked.status, await locked.text()]).toEqual([200, '']);
    expect(await ledger()).toEqual([]);
    expect(await rowOf()).toEqual({ state: 'disabled', address_tag_last: tag(HERE) });
    // Freed later: the report from the new address carries the change into the chain, the row follows it, and the
    // list counts the change — a tag the row took without an entry hid it for good.
    await pool.query(`UPDATE device SET state = 'active' WHERE rustdesk_id = '234567890'`);
    const freed = await report(THERE);
    expect([freed.status, await freed.text()]).toEqual([200, '']);
    expect(await observedOf()).toEqual([expect.objectContaining({ device_state: 'active', address_tag: tag(THERE), address_changed: true })]);
    expect(await rowOf()).toEqual({ state: 'active', address_tag_last: tag(THERE) });
    expect((await listAdminDevices({ prisma, pool })).summary.addressAlarms).toBe(1);
  });

  it('contract_theRowKeepsItsOldTagWhenTheChainTakesNothingAndTheRepeatCarriesTheChange', async () => {
    // Assigned, the way device assign does it later without its ledger entry.
    await register();
    await pool.query("INSERT INTO tenant (kind, name, contract_status) VALUES ('customer', 'Müller GmbH', 'active')");
    await pool.query(
      `UPDATE device SET state = 'active', tenant_id = (SELECT id FROM tenant WHERE kind = 'customer') WHERE rustdesk_id = '234567890'`);
    // A damaged last line is a damaged file: the source fails and the append stands (anchors.ts). The chain takes
    // nothing, the request layer answers 503 and the client repeats the report. The file is put right again
    // whatever the test finds, so that a failure stays with this test.
    const good = await readFile(anchors.path, 'utf8');
    await writeFile(anchors.path, `${good}{broken\n`);
    try {
      const failed = await report(THERE);
      expect([failed.status, await failed.json()]).toEqual([503, { error: 'ledger unavailable' }]);
      expect(await ledger()).toEqual([]);
      // The row keeps its old tag: the repeat of the report carries the change.
      expect(await rowOf()).toEqual({ state: 'active', address_tag_last: tag(HERE) });
    } finally {
      await writeFile(anchors.path, good);
    }
    // The source answers again: the repeated report is the entry of the change, the row follows it.
    const retry = await report(THERE);
    expect([retry.status, await retry.text()]).toEqual([200, '']);
    expect(await observedOf()).toEqual([expect.objectContaining({ address_tag: tag(THERE), address_changed: true })]);
    expect(await rowOf()).toEqual({ state: 'active', address_tag_last: tag(THERE) });
    await expect(verifyLedger(pool)).resolves.toMatchObject({ ok: true });
  });
});
