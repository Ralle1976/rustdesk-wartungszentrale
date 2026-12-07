import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client, type Pool } from 'pg';
import samples from '../../../tests/fixtures/stage-1-samples.json';
import { addressTag } from '../../lib/addressTag';
import { startTestDb, type TestDb } from '../../../tests/db/testdb';
import { resetLedger } from '../../../tests/db/helpers';
import { FileAnchors } from '../ledger/anchors';
import { createAnchor, verifyLedger } from '../ledger/ledger';

type Endpoint = 'heartbeat' | 'sysinfo' | 'conn' | 'alarm' | 'file';
type Entry = {
  seq: string;
  art: string;
  nutzlast: {
    type: string; event: string; reported: Record<string, unknown>; observed: Record<string, unknown>;
  };
};
const PATHS: Record<Endpoint, string> = {
  heartbeat: '/api/heartbeat', sysinfo: '/api/sysinfo', conn: '/api/audit/conn', alarm: '/api/audit/alarm', file: '/api/audit/file',
};
const KEY = 'schluessel-der-vertragstests-mit-32-zeichen';
const HERE = '203.0.113.10';
const THERE = '198.51.100.7';
const TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const UUID = samples.audit_new.uuid;

let db!: TestDb;
let owner!: Client;
let pool!: Pool;
let dir!: string;
let post!: Record<Endpoint | 'origin', (request: Request) => Promise<Response>>;

beforeAll(async () => {
  db = await startTestDb();
  owner = new Client({ connectionString: db.ownerUrl });
  await owner.connect();
  dir = await mkdtemp(join(tmpdir(), 'wartungszentrale-endpoints-'));
  const anchorFile = join(dir, 'ankers.jsonl');
  // The set of the process is made at the first call (api.ts): the variables stand before that.
  process.env.APP_DATABASE_URL = db.appUrl;
  process.env.DEVICE_ZONES = 'wartung.test=kunden,intern.test=intern';
  process.env.ADDRESS_TAG_KEY = KEY;
  process.env.ANCHOR_FILE = anchorFile;
  ({ pool } = await import('../../lib/db'));
  // The store as the rollout leaves it: the first anchor on the empty chain, right after the migration. Without it
  // nothing is appended to a chain that has entries (stage 2A).
  const anchors = new FileAnchors(anchorFile);
  await anchors.append(await createAnchor(pool, anchors));
  post = {
    heartbeat: (await import('../../app/api/heartbeat/route')).POST,
    sysinfo: (await import('../../app/api/sysinfo/route')).POST,
    conn: (await import('../../app/api/audit/conn/route')).POST,
    alarm: (await import('../../app/api/audit/alarm/route')).POST,
    file: (await import('../../app/api/audit/file/route')).POST,
    origin: (await import('../../app/api/herkunft/route')).GET,
  };
});

afterAll(async () => {
  await (await import('../../lib/prisma')).prisma.$disconnect();
  await Promise.all([owner?.end(), pool?.end()]);
  await db?.stop();
  await rm(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  // Back to an empty chain and empty devices, whatever a test left behind. The internal customer of the migration stays.
  await resetLedger(owner);
  await owner.query('TRUNCATE device');
  await owner.query("DELETE FROM tenant WHERE kind = 'customer'");
  // The line about a report that is not appended is expected by name in one test. The others stay quiet.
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
// GET /api/herkunft as the rollout calls it (tools/replay.mjs): from the address Traefik would report, to the host given.
const herkunft = (host = 'wartung.test') =>
  post.origin(new Request(`https://${host}/api/herkunft`, { headers: { host, 'x-real-ip': HERE } }));
const tag = (address: string) => addressTag(KEY, address);
const ledger = async (): Promise<Entry[]> =>
  (await pool.query<Entry>('SELECT seq, art, nutzlast FROM public.ledger_entry ORDER BY seq')).rows;

// Registers the device of the session samples and gives it a state and a customer, the way device assign does it
// later (task 7a) without its ledger entry: these tests are about the endpoints.
async function sessionDevice(state: 'active' | 'disabled' = 'active'): Promise<void> {
  await send('heartbeat', samples.heartbeat_with_session);
  await pool.query("INSERT INTO tenant (kind, name, contract_status) VALUES ('customer', 'Müller GmbH', 'active')");
  await pool.query(
    `UPDATE device SET state = $1, tenant_id = (SELECT id FROM tenant WHERE kind = 'customer') WHERE rustdesk_id = '234567890'`, [state]);
}

describe('contract with the stage 1 samples', () => {
  it('contract_heartbeatAnswersAnObjectThatChangesNothing', async () => {
    const response = await send('heartbeat', samples.heartbeat);
    expect(response.headers.get('content-type')).toContain('application/json');
    expect([response.status, await response.json()]).toEqual([200, {}]);
  });

  it('contract_sysinfoAnswersTheTextTheClientWaitsFor', async () => {
    const response = await send('sysinfo', samples.sysinfo);
    expect([response.status, await response.text()]).toEqual([200, 'SYSINFO_UPDATED']);
  });

  it('contract_auditAnswersEmpty', async () => {
    await sessionDevice();
    const reports: [Endpoint, object][] = [
      ['conn', samples.audit_new],
      ['conn', samples.audit_close],
      ['alarm', { id: '234567890', uuid: UUID, conn_id: 853, nonce: 'a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1', typ: 1, info: '{"ip":"203.0.113.10"}' }],
      ['file', { id: '234567890', uuid: UUID, conn_id: 853, nonce: 'f1f1f1f1-f1f1-4f1f-8f1f-f1f1f1f1f1f1', peer_id: '500752214', type: 0, path: 'C:\\Temp', is_file: true, info: '{}' }],
    ];
    for (const [endpoint, report] of reports) {
      const response = await send(endpoint, report);
      // The client treats anything but an empty body on a 2xx answer as a failed storage and sends the report again.
      expect([response.status, response.headers.get('content-type'), await response.text()]).toEqual([200, null, '']);
    }
    expect(await verifyLedger(pool)).toEqual({ ok: true, checked: 4 });
  });

  it('contract_fixtureDevicesRegisterThemselves', async () => {
    // The client sends the inventory first and the heartbeat in the same tick.
    await send('sysinfo', samples.sysinfo);
    await send('heartbeat', samples.heartbeat);
    const { rows } = await pool.query(`
      SELECT rustdesk_id, device_uuid, zone, state, tenant_id, client_version, hostname, os, username,
             last_seen_at IS NOT NULL AS seen, address_tag_last
      FROM device ORDER BY rustdesk_id`);
    expect(rows).toEqual([{
      rustdesk_id: '123456789', device_uuid: samples.heartbeat.uuid, zone: 'kunden', state: 'pending', tenant_id: null,
      client_version: '1005030', hostname: 'PC-KUNDE-01', os: 'windows / Windows 11 Pro - 11 (26200)',
      username: 'benutzer', seen: true, address_tag_last: tag(HERE),
    }]);
    // The heartbeat with a session and the connection samples belong to one other device. It is pending: nothing of it reaches the chain.
    await send('heartbeat', samples.heartbeat_with_session);
    await send('conn', samples.audit_new);
    const other = await pool.query('SELECT device_uuid, zone, state, tenant_id FROM device WHERE rustdesk_id = $1', ['234567890']);
    expect(other.rowCount).toBe(1);
    expect(other.rows[0]).toMatchObject({ device_uuid: UUID, zone: 'kunden', state: 'pending', tenant_id: null });
    expect(await ledger()).toEqual([]);
  });

  it('contract_connectionReportsKeepDeviceAndServerApart', async () => {
    await sessionDevice();
    await send('conn', samples.audit_new);
    await send('conn', samples.audit_close);
    const rows = await ledger();
    expect(rows.map((row) => [row.seq, row.art])).toEqual([['1', 'SESSION'], ['2', 'SESSION']]);
    expect(rows[0].nutzlast).toEqual({
      type: 'connection',
      // The event key: type, device, connection, nonce and action, as JSON text (decision 29).
      event: `["connection","234567890","${UUID}","853","${samples.audit_new.nonce}","new"]`,
      reported: {
        id: '234567890', uuid: UUID, conn_id: '853', session_id: '0', nonce: samples.audit_new.nonce, action: 'new',
        // The address of the other side as the device named it, as a tag only: the address itself never reaches the chain.
        peer_tag: tag(samples.audit_new.ip),
      },
      observed: {
        zone: 'kunden', device_state: 'active', received_at: expect.stringMatching(TIME), address_tag: tag(HERE), address_changed: false,
      },
    });
    // The chain, which cannot be deleted, holds the tag and not the address the device sent.
    expect(JSON.stringify(rows[0].nutzlast)).not.toContain(samples.audit_new.ip);
    // session_id is beyond what a JavaScript number carries: every digit as the device sent it.
    expect(rows[1].nutzlast.reported).toMatchObject({ session_id: '1843028301122343700', action: 'close' });
    expect(await verifyLedger(pool)).toEqual({ ok: true, checked: 2 });
  });

  it('contract_fileReportKeepsNoPathAndNoNames', async () => {
    await sessionDevice();
    const response = await send('file', {
      id: '234567890', uuid: UUID, peer_id: '500752214', conn_id: 853, type: 0,
      path: 'C:\\ExampleData\\kunde\\Dokumente', is_file: false,
      info: '{"ip":"203.0.113.10","name":"Admin-PC","num":2,"files":[["Vertrag.pdf",1024],["Kundenliste.xlsx",2048]]}',
      nonce: 'f1f1f1f1-f1f1-4f1f-8f1f-f1f1f1f1f1f1',
    });
    expect(await response.text()).toBe('');
    const [row] = await ledger();
    expect(row.nutzlast.reported).toEqual({
      id: '234567890', uuid: UUID, conn_id: '853', nonce: 'f1f1f1f1-f1f1-4f1f-8f1f-f1f1f1f1f1f1', peer_id: '500752214', type: '0', is_file: false, anzahl_dateien: '2',
    });
    // A file report has no action: its key says null there.
    expect(JSON.parse(row.nutzlast.event)).toEqual(['file', '234567890', UUID, '853', 'f1f1f1f1-f1f1-4f1f-8f1f-f1f1f1f1f1f1', null]);
    // What the append-only ledger must never carry (design, section 6).
    const text = JSON.stringify(row.nutzlast);
    for (const name of ['Vertrag', 'Kundenliste', 'Dokumente', 'Admin-PC']) expect(text).not.toContain(name);
  });

  it('contract_alarmReportKeepsTheTypeAndNoText', async () => {
    await sessionDevice();
    await send('alarm', {
      id: '234567890', uuid: UUID, conn_id: 853, nonce: 'a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1', typ: 1, info: '{"ip":"203.0.113.10","name":"Admin-PC"}',
    });
    const [row] = await ledger();
    expect(row.nutzlast).toEqual({
      type: 'alarm',
      // The event key of a report without an action: null there, like the key of a file report.
      event: JSON.stringify(['alarm', '234567890', UUID, '853', 'a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1', null]),
      reported: { id: '234567890', uuid: UUID, conn_id: '853', nonce: 'a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1', typ: '1' },
      observed: expect.objectContaining({ device_state: 'active', address_tag: tag(HERE) }),
    });
    // info is free text of the client: the chain, which cannot be deleted, never gets it.
    expect(JSON.stringify(row.nutzlast)).not.toContain('Admin-PC');
  });

  it('contract_unknownFieldsNeverReachTheDatabase', async () => {
    // A client may add options to the inventory, and one of them can be a password.
    await send('sysinfo', { ...samples.sysinfo, 'preset-address-book-password': 'geheim' });
    await send('heartbeat', { ...samples.heartbeat, conns: [853], 'preset-address-book-password': 'geheim' });
    const text = JSON.stringify((await pool.query('SELECT * FROM device')).rows);
    expect(text).not.toContain('geheim');
    expect(text).not.toContain('conns');
  });

  it('contract_theHostHeaderNamesTheZone', async () => {
    // Behind Traefik the host header is the router that let the request through. The forwarded host is not read.
    const headers = { host: 'intern.test', 'x-forwarded-host': 'wartung.test' };
    await send('heartbeat', samples.heartbeat_with_session, headers);
    await pool.query(`UPDATE device SET state = 'active', tenant_id = (SELECT id FROM tenant WHERE kind = 'internal') WHERE zone = 'intern'`);
    await send('conn', samples.audit_new, headers);
    const [row] = await ledger();
    expect(row.nutzlast.observed).toMatchObject({ zone: 'intern', device_state: 'active' });
    expect((await pool.query('SELECT zone FROM device')).rows).toEqual([{ zone: 'intern' }]);
  });

  it('contract_anAddressRegistersAtMostItsBudget', async () => {
    const header = { 'x-real-ip': '203.0.113.99' };
    // LIMITS.registration: 120 new devices in 10 minutes per address.
    for (let index = 0; index < 120; index += 1) {
      expect((await send('heartbeat', { id: String(index), uuid: 'u' }, header)).status).toBe(200);
    }
    expect((await send('heartbeat', { id: '120', uuid: 'u' }, header)).status).toBe(429);
    // A device that is known already costs nothing from the budget and is still served.
    expect((await send('heartbeat', { id: '0', uuid: 'u' }, header)).status).toBe(200);
    expect((await pool.query('SELECT count(*)::int AS count FROM device')).rows[0].count).toBe(120);
  });
});

describe('which devices reach the chain', () => {
  it('contract_aPendingDeviceIsNotAppended', async () => {
    const response = await send('conn', samples.audit_new);
    // The client treats anything but an empty body on a 2xx answer as a failed storage and sends the report again.
    expect([response.status, await response.text()]).toEqual([200, '']);
    expect(await ledger()).toEqual([]);
    // The event is counted in the log line, and the line names no field of the device.
    expect(console.info).toHaveBeenCalledWith(expect.stringMatching(/^audit report of a pending device not appended \(\d+ so far\)$/));
  });

  it('contract_anAssignedDeviceIsAppended', async () => {
    await sessionDevice();
    expect((await send('conn', samples.audit_new)).status).toBe(200);
    const rows = await ledger();
    expect(rows.map((row) => row.art)).toEqual(['SESSION']);
    expect(rows[0].nutzlast.observed).toMatchObject({ device_state: 'active' });
  });

  it('contract_aDisabledDeviceIsNotAppended', async () => {
    await sessionDevice('disabled');
    expect((await send('conn', samples.audit_new)).status).toBe(200);
    expect(await ledger()).toEqual([]);
    expect(console.info).toHaveBeenCalledWith(expect.stringMatching(/^audit report of a disabled device not appended \(\d+ so far\)$/));
  });
});

describe('the address in the chain', () => {
  it('contract_aChangedAddressIsMarked', async () => {
    await sessionDevice();
    await send('conn', samples.audit_new, { 'x-real-ip': THERE });
    await send('conn', samples.audit_close, { 'x-real-ip': HERE });
    const rows = await ledger();
    expect(rows.map((row) => row.nutzlast.observed.address_tag)).toEqual([tag(THERE), tag(HERE)]);
    // The heartbeat that registered the device came from HERE: the report from THERE is the change and moved the tag of the row with it, so the report from HERE is the change back.
    expect(rows.map((row) => row.nutzlast.observed.address_changed)).toEqual([true, true]);
    expect((await pool.query('SELECT address_tag_last FROM device')).rows).toEqual([{ address_tag_last: tag(HERE) }]);
  });
});

describe('the diagnostic route', () => {
  it('contract_herkunftNamesWhatTheConsoleSeesAndRefusesAnUnknownHost', async () => {
    // Behind the zone check of the device endpoints, and it stores nothing.
    const plain = await herkunft();
    expect([plain.status, await plain.json()]).toEqual([200, { zone: 'kunden', address: HERE, address_tag: tag(HERE) }]);
    const unknown = await herkunft('other.test');
    expect([unknown.status, await unknown.json()]).toEqual([404, { error: 'unknown zone' }]);
    expect(await ledger()).toEqual([]);
  });
});
