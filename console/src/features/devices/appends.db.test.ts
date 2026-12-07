import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { Client, type Pool } from 'pg';
import samples from '../../../tests/fixtures/stage-1-samples.json';
import { addressTag } from '../../lib/addressTag';
import { startTestDb, type TestDb } from '../../../tests/db/testdb';
import { INSERT, resetLedger } from '../../../tests/db/helpers';
import { FileAnchors } from '../ledger/anchors';
import { createAnchor, verifyLedger } from '../ledger/ledger';

// What the audit endpoints append to the chain, and what they answer when the chain takes nothing: what a report
// carries into the chain, a failed append, a repeated report and the alarms of the ledger (stage 2A). The answers of
// the client's contract stand in endpoints.db.test.ts.
let db!: TestDb;
let owner!: Client;
let pool!: Pool;
let anchors: FileAnchors;
let post!: Record<'heartbeat' | 'conn' | 'alarm', (request: Request) => Promise<Response>>;
type Entry = { seq: string; art: string };
type Nutzlast = { event: string; reported: Record<string, unknown>; observed: Record<string, unknown> };

const KEY = 'schluessel-der-anhaenge-mit-32-zeichen';
const HERE = '203.0.113.10';
const THERE = '198.51.100.7';
const PATHS = { heartbeat: '/api/heartbeat', conn: '/api/audit/conn', alarm: '/api/audit/alarm' };
const UUID = samples.audit_new.uuid;
const tag = (address: string): string => addressTag(KEY, address);

beforeAll(async () => {
  db = await startTestDb();
  owner = new Client({ connectionString: db.ownerUrl });
  await owner.connect();
  const dir = await mkdtemp(join(tmpdir(), 'wartungszentrale-appends-'));
  const anchorFile = join(dir, 'ankers.jsonl');
  // The set of the process is made at the first call (api.ts): the variables stand before that.
  process.env.APP_DATABASE_URL = db.appUrl;
  process.env.DEVICE_ZONES = 'wartung.test=kunden';
  process.env.ADDRESS_TAG_KEY = KEY;
  process.env.ANCHOR_FILE = anchorFile;
  ({ pool } = await import('../../lib/db'));
  const [heartbeat, conn, alarm] = await Promise.all([
    import('../../app/api/heartbeat/route'), import('../../app/api/audit/conn/route'), import('../../app/api/audit/alarm/route'),
  ]);
  post = { heartbeat: heartbeat.POST, conn: conn.POST, alarm: alarm.POST };
  anchors = new FileAnchors(anchorFile);
});

afterAll(async () => {
  await (await import('../../lib/prisma')).prisma.$disconnect();
  await Promise.all([owner?.end(), pool?.end()]);
  await db?.stop();
  if (anchors) await rm(dirname(anchors.path), { recursive: true, force: true });
});

beforeEach(async () => {
  await resetLedger(owner);
  await owner.query('TRUNCATE device');
  await owner.query("DELETE FROM tenant WHERE kind = 'customer'");
  // The store as the rollout leaves it: the first anchor on the empty chain. Only a test empties the file; in
  // operation it is only appended to.
  await writeFile(anchors.path, '');
  await anchors.append(await createAnchor(pool, anchors));
  // The lines about a report that is not appended, about a repeat and about a report without a nonce, and the warning
  // about a possible pre-emption are expected by name. The others stay quiet.
  vi.spyOn(console, 'info').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

// A message as the client sends it: JSON, without a login, from the address given, by default the one Traefik would report.
const send = (endpoint: 'heartbeat' | 'conn' | 'alarm', message: unknown, address = HERE) =>
  post[endpoint](new Request(`https://wartung.test${PATHS[endpoint]}`, {
    method: 'POST', headers: { host: 'wartung.test', 'content-type': 'application/json', 'x-real-ip': address },
    body: JSON.stringify(message),
  }));
const ledger = async (): Promise<Entry[]> =>
  (await pool.query<Entry>('SELECT seq, art FROM public.ledger_entry ORDER BY seq')).rows;
// The payloads of the chain, in the order of the chain.
const payloads = async (): Promise<Nutzlast[]> =>
  (await pool.query<{ nutzlast: Nutzlast }>('SELECT nutzlast FROM public.ledger_entry ORDER BY seq')).rows.map((row) => row.nutzlast);

// Registers the device of the session samples and makes it an assigned device, the way device assign does it
// later (task 7a) without its ledger entry.
async function sessionDevice(): Promise<void> {
  await send('heartbeat', samples.heartbeat_with_session);
  await pool.query("INSERT INTO tenant (kind, name, contract_status) VALUES ('customer', 'Müller GmbH', 'active')");
  await pool.query(
    `UPDATE device SET state = 'active', tenant_id = (SELECT id FROM tenant WHERE kind = 'customer') WHERE rustdesk_id = '234567890'`);
}

describe('what a report carries into the chain', () => {
  it('appends_thePeerAddressReachesTheChainOnlyAsATag', async () => {
    await sessionDevice();
    // The address of the other side as the device names it: another one than the address of the sender, to tell the two apart.
    await send('conn', { ...samples.audit_new, ip: THERE });
    await send('conn', samples.audit_close);
    const [newReport, closeReport] = await payloads();
    // The tag of the peer address, by the same key as the tag of the sender; the sender keeps the tag of its own address.
    expect(newReport.reported).toMatchObject({ peer_tag: tag(THERE) });
    expect(newReport.observed).toMatchObject({ address_tag: tag(HERE) });
    // The chain, which cannot be deleted, holds no address: neither the one the device named nor the one of the sender.
    expect(newReport.reported).not.toHaveProperty('ip');
    for (const address of [THERE, HERE]) expect(JSON.stringify(newReport)).not.toContain(address);
    // A report that names no address carries no tag.
    expect(closeReport.reported).not.toHaveProperty('peer_tag');
    expect(await verifyLedger(pool)).toEqual({ ok: true, checked: 2 });
  });

  it('appends_aReferenceOfAnAuditIsKeptOnlyAsAnIdentifier', async () => {
    await sessionDevice();
    await send('conn', { ...samples.audit_new, conn_audit_ref: 'ref-7391.abc:ID_1' });
    // Free text, as a client could send it, longer than any identifier: the report is stored, the reference is not.
    // An alarm report keeps its reference by the same rule.
    await send('conn', { ...samples.audit_close, conn_audit_ref: `ein Verweis ${'x'.repeat(190)}` });
    await send('alarm', { id: '234567890', uuid: UUID, conn_id: 853, nonce: 'a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1', typ: 1, conn_audit_ref: 'ref 2' });
    const [kept, dropped, alarmReport] = await payloads();
    expect(kept.reported).toMatchObject({ conn_audit_ref: 'ref-7391.abc:ID_1' });
    expect(dropped.reported).not.toHaveProperty('conn_audit_ref');
    expect(alarmReport.reported).not.toHaveProperty('conn_audit_ref');
    expect(await ledger()).toHaveLength(3);
  });

  // Stands here because the file of the connection reports is at the line limit.
  it('contract_connReportKeepsHowTheSessionWasAuthorised', async () => {
    // The report after a successful login carries no action: it is the evidence that the session was authorised,
    // and how. peer is the pair [ID, name] of the controller: the name is text of the other side.
    const report = {
      id: '234567890', uuid: UUID, conn_id: 853, session_id: 1843028301122343700, nonce: '0badcafe-0000-4000-8000-00000000000a',
      peer: ['500752214', 'Admin-PC'], type: 0, primary_auth: 2, two_factor: 1,
    };
    await sessionDevice();
    const answer = await send('conn', report);
    expect([answer.status, await answer.text()]).toEqual([200, '']);
    const [entry] = await payloads();
    expect(entry.reported).toEqual({
      id: '234567890', uuid: UUID, conn_id: '853', session_id: '1843028301122343700', nonce: '0badcafe-0000-4000-8000-00000000000a',
      type: '0', primary_auth: '2', two_factor: '1', peer_id: '500752214',
    });
    // Absence is compared with undefined, never with in or toHaveProperty: a key can stand with undefined.
    expect(entry.reported.action).toBeUndefined();
    // The report names no ip: there is no tag of a peer address.
    expect(entry.reported.peer_tag).toBeUndefined();
    // No action in this report: null stands in the key where the action of the others stands.
    expect(entry.event).toBe(JSON.stringify(['connection', '234567890', UUID, '853', '0badcafe-0000-4000-8000-00000000000a', null]));
    for (const name of ['Admin', 'Admin-PC']) expect(JSON.stringify(entry)).not.toContain(name);
    // The same report again: 200 with an empty body, as stored. The unique index refused the second row.
    const repeat = await send('conn', report);
    expect([repeat.status, await repeat.text()]).toEqual([200, '']);
    expect(await ledger()).toHaveLength(1);
    expect(await verifyLedger(pool)).toEqual({ ok: true, checked: 1 });
    // A controller named in another form: the report is stored with its codes, without peer_id.
    const otherForm = { ...report, conn_id: 854, nonce: '0badcafe-0000-4000-8000-00000000000b', peer: ['Max Mustermann', 'x'] };
    expect((await send('conn', otherForm)).status).toBe(200);
    const entries = await payloads();
    expect(entries).toHaveLength(2);
    expect(entries[1].reported).toEqual({
      id: '234567890', uuid: UUID, conn_id: '854', session_id: '1843028301122343700', nonce: '0badcafe-0000-4000-8000-00000000000b',
      type: '0', primary_auth: '2', two_factor: '1',
    });
    expect(entries[1].reported.peer_id).toBeUndefined();
    expect(JSON.stringify(entries[1])).not.toContain('Mustermann');
    expect(await verifyLedger(pool)).toEqual({ ok: true, checked: 2 });
  });
});

describe('appends of the audit endpoints', () => {
  it('appends_aFailedAppendAnswers503AndTheRepeatGoesIn', async () => {
    await sessionDevice();
    // The owner takes the right to append away from the application for a moment: every append fails now.
    await owner.query('REVOKE INSERT ON public.ledger_entry FROM wartung_app');
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const response = await send('conn', samples.audit_new);
      expect([response.status, response.headers.get('retry-after'), await response.json()]).toEqual([503, '10', { error: 'ledger unavailable' }]);
      // A refused row is no alarm of the chain: the line names the failure by name and code, nothing of the device.
      expect(log).toHaveBeenCalledWith('ledger append failed: error (42501)');
    } finally {
      // Behind the expectations: mockRestore() empties the calls of the spy.
      log.mockRestore();
      await owner.query('GRANT INSERT ON public.ledger_entry TO wartung_app');
    }
    expect(await ledger()).toEqual([]);
    // Restored: the report the client repeats goes into the chain.
    expect((await send('conn', samples.audit_new)).status).toBe(200);
    expect(await ledger()).toEqual([{ seq: '1', art: 'SESSION' }]);
  });

  it('appends_aRepeatedReportIsStoredOnce', async () => {
    // The client repeats a report when the answer to the first attempt was lost: the same message, with the same nonce.
    await sessionDevice();
    expect([(await send('conn', samples.audit_new)).status, (await send('conn', samples.audit_new)).status]).toEqual([200, 200]);
    expect(await ledger()).toEqual([{ seq: '1', art: 'SESSION' }]);
    expect(await verifyLedger(pool)).toEqual({ ok: true, checked: 1 });
    // The repeat is counted, and the line names no field of the device. From the same address as the entry: no warning.
    expect(console.info).toHaveBeenCalledWith(expect.stringMatching(/^audit report received again, the entry in the chain counts \(\d+ so far\)$/));
    expect(console.warn).not.toHaveBeenCalled();
  });

  it('appends_aReportWithoutANonceIsStoredEveryTime', async () => {
    // A file or alarm report may come without a nonce. Nothing then tells a second report from a repeat of the first,
    // so the key is not built from the content: every one is stored, under the time of its receipt (decision 42).
    const report = { id: '234567890', uuid: UUID, conn_id: 853, session_id: 0, action: 'new' };
    await sessionDevice();
    for (let index = 0; index < 3; index += 1) expect((await send('conn', report)).status).toBe(200);
    const entries = await payloads();
    expect(entries).toHaveLength(3);
    // The key carries null for the nonce and, as its last part, the time of receipt that stands in the payload.
    expect(entries.map((entry) => JSON.parse(entry.event)))
      .toEqual(entries.map((entry) => ['connection', '234567890', UUID, '853', null, 'new', entry.observed.received_at]));
    expect(await verifyLedger(pool)).toEqual({ ok: true, checked: 3 });
    expect(console.info).toHaveBeenCalledWith(expect.stringMatching(/^audit report without nonce, stored by its time of receipt \(\d+ so far\)$/));
    // None of them counted as a repeat.
    expect(console.info).not.toHaveBeenCalledWith(expect.stringMatching(/received again/));
  });

  it('appends_aRepeatFromAnotherAddressWritesAPossiblePreEmptionWarning', async () => {
    await sessionDevice();
    await send('conn', samples.audit_new);
    // The same message from another address: for the chain it is the repeat of a stored report, and it may be somebody
    // acting as the device before it could (decision 43). The entry counts, and the operator gets a warning.
    const repeat = await send('conn', samples.audit_new, THERE);
    expect([repeat.status, await repeat.text()]).toEqual([200, '']);
    expect(await ledger()).toEqual([{ seq: '1', art: 'SESSION' }]);
    // One line, with the fixed identifier and the number of the entry, and no field of the device.
    expect(console.warn).toHaveBeenCalledTimes(1);
    expect(console.warn).toHaveBeenCalledWith('possible_pre_emption: audit report received again from another address, entry 1 in the chain counts (1 so far)');
  });

  it('appends_aLedgerAlarmAnswers503AndTheNextReportGoesInAfterTheRepair', async () => {
    await sessionDevice();
    await send('conn', samples.audit_new);
    // A new anchor at the head, as an operator makes it at the end of a day.
    await anchors.append(await createAnchor(pool, anchors));
    const { rows: [row] } = await pool.query<{ seq: string; hash: string; hash_vorgaenger: string; art: string; nutzlast_canonical: string }>(
      'SELECT seq, hash, hash_vorgaenger, art, nutzlast_canonical FROM public.ledger_entry');
    // A restored backup: the owner rewinds the chain behind the anchor.
    await owner.query('ALTER TABLE public.ledger_entry DISABLE TRIGGER ledger_entry_immutable');
    await owner.query('DELETE FROM public.ledger_entry');
    await owner.query('ALTER TABLE public.ledger_entry ENABLE TRIGGER ledger_entry_immutable');
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const response = await send('conn', samples.audit_new);
    expect([response.status, response.headers.get('retry-after'), await response.json()]).toEqual([503, '10', { error: 'ledger unavailable' }]);
    // The operator gets the alarm with its code, and the line holds numbers only.
    expect(log).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledWith('alarm LEDGER_ANCHOR_VIOLATION: comparison behind, anchor 1, head 0');
    log.mockRestore();
    expect(await ledger()).toEqual([]);
    // The repair: the backup is restored, entry for entry. The next report of the client goes in, and the chain verifies.
    await owner.query(INSERT, [row.seq, row.hash, row.hash_vorgaenger, row.art, row.nutzlast_canonical]);
    expect((await send('conn', samples.audit_close)).status).toBe(200);
    expect(await verifyLedger(pool)).toEqual({ ok: true, checked: 2 });
    expect(await ledger()).toEqual([{ seq: '1', art: 'SESSION' }, { seq: '2', art: 'SESSION' }]);
  });

  it('appends_aLostAnchorFileAnswers503AndIsAnAlarm', async () => {
    await sessionDevice();
    await send('conn', samples.audit_new);
    // The anchor file is lost: empty. The chain has entries, and nothing says how far it was trusted.
    await writeFile(anchors.path, '');
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const response = await send('conn', samples.audit_close);
    expect([response.status, response.headers.get('retry-after')]).toEqual([503, '10']);
    expect(log).toHaveBeenCalledWith('alarm LEDGER_ANCHOR_MISSING: head 1');
    log.mockRestore();
    expect(await ledger()).toEqual([{ seq: '1', art: 'SESSION' }]);
  });
});
