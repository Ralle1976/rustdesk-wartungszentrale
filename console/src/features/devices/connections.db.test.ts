import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { Client, type Pool } from 'pg';
import { startTestDb, testPool, type TestDb } from '../../../tests/db/testdb';
import { INSERT, refusedBy, resetLedger } from '../../../tests/db/helpers';
import { FileAnchors } from '../ledger/anchors';
import { buildEntry } from '../ledger/chain';
import { appendLedger, createAnchor, verifyLedger } from '../ledger/ledger';
import { listConnections } from './connections';
import { eventKey } from './endpoints';

let db!: TestDb;
let owner!: Client;
let pool!: Pool;
let anchors: FileAnchors;
// The clock of the server for the reports of a test, an hour ago: the view compares with now(), and a fixed time would
// turn an open connection incomplete a day after the test was written.
let anHourAgo: string;
const UUID = 'MDAwMDAwMDAtMDAwMC00MDAwLTgwMDAtMDAwMDAwMDAwMDAy';

beforeAll(async () => {
  db = await startTestDb();
  owner = new Client({ connectionString: db.ownerUrl });
  pool = testPool(db.appUrl);
  await owner.connect();
  // The source of production: a file outside the database, with the first anchor on the empty chain, as the
  // rollout makes it right after the migration. From then on the store is never empty.
  anchors = new FileAnchors(join(await mkdtemp(join(tmpdir(), 'wartungszentrale-connections-')), 'ankers.jsonl'));
  await anchors.append(await createAnchor(pool, anchors));
});

afterAll(async () => {
  await Promise.all([owner?.end(), pool?.end()]);
  await db?.stop();
  if (anchors) await rm(dirname(anchors.path), { recursive: true, force: true });
});

beforeEach(async () => {
  await resetLedger(owner);
  anHourAgo = new Date(Date.now() - 3_600_000).toISOString();
});

type Other = { id?: string; zone?: 'kunden' | 'intern'; conn?: string; at?: string };

// A connection report as the endpoint stores it (endpoints.ts): its event key, the device's part and the server's
// part with the clock of the server. at is that clock, by default the one of the test.
const report = (action: 'new' | 'close', nonce: string, other: Other = {}) => {
  const fields = { id: other.id ?? '234567890', uuid: UUID, conn_id: other.conn ?? '853', nonce, action };
  const receivedAt = other.at ?? anHourAgo;
  return appendLedger(pool, {
    kind: 'SESSION',
    payload: {
      type: 'connection',
      event: eventKey('connection', fields, receivedAt),
      reported: { ...fields, session_id: '0' },
      observed: {
        zone: other.zone ?? 'kunden', device_state: 'active', received_at: receivedAt,
        address_tag: '0123456789abcdef', address_changed: false,
      },
    },
  }, anchors);
};

describe('view verbindung', () => {
  it('view_isEmptyWithoutReports', async () => {
    expect((await listConnections(pool)).rows).toEqual([]);
  });

  it('view_pairsNewAndClose', async () => {
    await report('new', 'n1');
    await report('close', 'n2');
    expect((await listConnections(pool)).rows).toEqual([{
      rustdeskId: '234567890', deviceUuid: UUID, connId: '853', zone: 'kunden', sessionNo: 1,
      startedAt: expect.any(Date), endedAt: expect.any(Date), durationSeconds: 0, complete: true,
    }]);
  });

  it('view_leavesAnOpenConnectionOpenUntilADayIsOver', async () => {
    // Both clocks are relative to the clock of the test, so that the test does not depend on the date.
    await report('new', 'n1');
    expect((await listConnections(pool)).rows).toMatchObject([{ startedAt: expect.any(Date), endedAt: null, durationSeconds: null, complete: null }]);
    // The time is the clock of the server at receipt, inside the hashed payload: nobody moves it without breaking the chain.
    await report('new', 'n2', { conn: '854', at: new Date(Date.now() - 25 * 3_600_000).toISOString() });
    // The older beginning comes first, and a day without an end makes the connection incomplete.
    expect((await listConnections(pool)).rows).toMatchObject([
      { connId: '854', endedAt: null, durationSeconds: null, complete: false },
      { connId: '853', complete: null },
    ]);
  });

  it('view_countsARepeatedReportOnce', async () => {
    // The client repeats a report it got no confirmation for, with the same nonce. The event key is part of the
    // payload, so the database refuses the second entry, whatever else it carries (migration 20261125135000_audit_once).
    await report('new', 'n1');
    const repeat = await refusedBy(report('new', 'n1'));
    expect(repeat).toMatchObject({ code: '23505', constraint: 'ledger_entry_ereignis_once' });
    await report('close', 'n2');
    expect(await verifyLedger(pool)).toEqual({ ok: true, checked: 2 });
    expect((await listConnections(pool)).rows).toMatchObject([{ sessionNo: 1, complete: true }]);
  });

  it('view_pairsACloseWithTheLatestNew', async () => {
    // The first connection never reported its end, for example after a power cut.
    await report('new', 'n1');
    await report('new', 'n2');
    await report('close', 'n3');
    expect((await listConnections(pool)).rows).toMatchObject([
      { sessionNo: 1, endedAt: null, complete: null },
      { sessionNo: 2, endedAt: expect.any(Date), complete: true },
    ]);
  });

  it('view_listsACloseWithoutANewAsIncomplete', async () => {
    await report('close', 'n1');
    expect((await listConnections(pool)).rows).toMatchObject([
      { sessionNo: 0, startedAt: null, endedAt: expect.any(Date), durationSeconds: null, complete: false },
    ]);
  });

  it('view_keepsDevicesConnectionsAndZonesApart', async () => {
    await report('new', 'n1');
    await report('new', 'n2', { id: '123456789' });
    await report('new', 'n3', { conn: '854' });
    await report('new', 'n4', { zone: 'intern' });
    // The order of the view: one begin for all four (the clock of the test), then ID, connection and zone.
    expect((await listConnections(pool)).rows.map((row) => [row.rustdeskId, row.connId, row.zone, row.sessionNo])).toEqual([
      ['123456789', '853', 'kunden', 1], ['234567890', '853', 'intern', 1],
      ['234567890', '853', 'kunden', 1], ['234567890', '854', 'kunden', 1],
    ]);
  });

  it('view_doesNotFailOnARowWithABrokenTime', async () => {
    await report('new', 'n1');
    // A row no endpoint writes: the owner inserts it by hand, with a fitting hash, and a text that is no time where
    // the endpoint puts the clock of the server (decision 44).
    const { rows: [head] } = await owner.query<{ hash: string }>('SELECT hash FROM public.ledger_entry ORDER BY seq DESC');
    const fields = { id: '234567890', uuid: UUID, conn_id: '853', nonce: 'n9', action: 'close' };
    const { hash, payloadCanonical } = buildEntry(2n, head.hash, 'SESSION', {
      type: 'connection', event: eventKey('connection', fields, anHourAgo),
      reported: { ...fields, session_id: '0' },
      observed: {
        zone: 'kunden', device_state: 'active', received_at: 'keine Zeit', address_tag: '0123456789abcdef', address_changed: false,
      },
    });
    await owner.query(INSERT, ['2', hash, head.hash, 'SESSION', payloadCanonical]);
    // The close with the broken time counts as no end: the connection stays open, and the view still answers.
    expect((await listConnections(pool)).rows).toMatchObject([{ connId: '853', startedAt: expect.any(Date), endedAt: null, complete: null }]);
  });

  it('listConnections_filtersByDevice', async () => {
    await report('new', 'n1');
    await report('new', 'n2', { id: '123456789' });
    expect((await listConnections(pool, { rustdeskId: '123456789' })).rows.map((row) => row.rustdeskId)).toEqual(['123456789']);
    expect(await verifyLedger(pool)).toMatchObject({ ok: true });
  });

  it('view_holdsTheFilterInTheOrderOfItsPartition', async () => {
    // The read of one device is the path an operator takes; without this index it walks every connection report of
    // the chain. The definition is asserted, not a plan: the planner may take another index when the table is small.
    const { rows } = await owner.query<{ definition: string }>(
      `SELECT indexdef AS definition FROM pg_indexes
       WHERE schemaname = 'public' AND indexname = 'ledger_entry_connection_ordnung'`);
    expect(rows).toHaveLength(1);
    // The column list in the order of the window partition, the chain number last: an exchanged part or a missing
    // seq would leave the window sorting again and the measured gain gone. The parentheses are PostgreSQL's print.
    expect(rows[0].definition).toContain(
      "((((nutzlast -> 'reported'::text) ->> 'id'::text)), " +
      "(((nutzlast -> 'reported'::text) ->> 'uuid'::text)), " +
      "(((nutzlast -> 'reported'::text) ->> 'conn_id'::text)), " +
      "(((nutzlast -> 'observed'::text) ->> 'zone'::text)), seq)");
    expect(rows[0].definition).toContain("WHERE ((art = 'SESSION'::text) AND ((nutzlast ->> 'type'::text) = 'connection'::text))");
  });

  it('listConnections_readsInPages', async () => {
    for (const conn of ['853', '854', '855']) await report('new', `n${conn}`, { conn });
    const first = await listConnections(pool, { limit: 2 });
    expect([first.page, first.limit, first.hasMore, first.rows.map((row) => row.connId)]).toEqual([1, 2, true, ['853', '854']]);
    const second = await listConnections(pool, { limit: 2, page: 2 });
    expect([second.page, second.hasMore, second.rows.map((row) => row.connId)]).toEqual([2, false, ['855']]);
    // Left out: 100 rows. Above the maximum: 1000. Not a whole number of 1 or more: refused.
    expect((await listConnections(pool)).limit).toBe(100);
    expect((await listConnections(pool, { limit: 5000 })).limit).toBe(1000);
    await expect(listConnections(pool, { limit: 0 })).rejects.toThrow('limit must be');
    await expect(listConnections(pool, { page: -1 })).rejects.toThrow('page must be');
  });

  it('index_holdsTheConnectionReportsOnly', async () => {
    // The definition as PostgreSQL prints it; which casts it names is not part of the plan.
    const { rows } = await owner.query<{ indexdef: string }>(
      "SELECT indexdef FROM pg_indexes WHERE indexname = 'ledger_entry_connection'");
    expect(rows[0].indexdef).toMatch(/^CREATE INDEX ledger_entry_connection ON public\.ledger_entry USING btree \(seq\) WHERE /);
    expect(rows[0].indexdef).toContain("art = 'SESSION'");
    expect(rows[0].indexdef).toContain("'type'");
  });
});
