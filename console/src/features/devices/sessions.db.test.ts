import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { Client, type Pool } from 'pg';
import { startTestDb, testPool, type TestDb } from '../../../tests/db/testdb';
import { resetLedger } from '../../../tests/db/helpers';
import { FileAnchors } from '../ledger/anchors';
import { appendLedger, createAnchor } from '../ledger/ledger';
import { eventKey } from './endpoints';
import { listSessions } from './sessions';

let db!: TestDb;
let owner!: Client;
let pool!: Pool;
let anchors: FileAnchors;
// The clock of the server for the reports of a test: the view compares with now(), and a fixed time would turn an
// open session incomplete a day after the test was written.
let anHourAgo: string;
let twoHoursAgo: string;
const UUID = 'MDAwMDAwMDAtMDAwMC00MDAwLTgwMDAtMDAwMDAwMDAwMDAy';

beforeAll(async () => {
  db = await startTestDb();
  owner = new Client({ connectionString: db.ownerUrl });
  pool = testPool(db.appUrl);
  await owner.connect();
  anchors = new FileAnchors(join(await mkdtemp(join(tmpdir(), 'wartungszentrale-sessions-')), 'ankers.jsonl'));
  await anchors.append(await createAnchor(pool, anchors));
});

afterAll(async () => {
  await Promise.all([owner?.end(), pool?.end()]);
  await db?.stop();
  if (anchors) await rm(dirname(anchors.path), { recursive: true, force: true });
});

beforeEach(async () => {
  await resetLedger(owner);
  await owner.query('DELETE FROM public.device');
  const now = Date.now();
  anHourAgo = new Date(now - 3_600_000).toISOString();
  twoHoursAgo = new Date(now - 2 * 3_600_000).toISOString();
});

type Other = { id?: string; zone?: 'kunden' | 'intern'; conn?: string; at?: string; nonce?: string };

// A connection report as the endpoint stores it (endpoints.ts): its event key, the device's part and the server's
// part with the clock of the server.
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

// A device of the list, with its name and its customer.
const device = async (rustdeskId: string, hostname: string, tenant: string): Promise<void> => {
  const { rows } = await owner.query<{ id: string }>(
    `INSERT INTO public.tenant (kind, name, contract_status) VALUES ('customer', $1, 'active') RETURNING id`,
    [tenant],
  );
  await owner.query(
    `INSERT INTO public.device (rustdesk_id, device_uuid, zone, state, tenant_id, hostname, first_seen_at)
     VALUES ($1, $2, 'kunden', 'active', $3, $4, now())`,
    [rustdeskId, UUID, rows[0].id, hostname],
  );
};

describe('the sessions of the page', () => {
  it('sessions_readThePairedReportsAsOneSession', async () => {
    await report('new', 'n1');
    await report('close', 'n2');
    const page = await listSessions(pool);
    expect(page.total).toBe(1);
    expect(page.rows).toMatchObject([{
      rustdeskId: '234567890', deviceUuid: UUID, connId: '853', zone: 'kunden', sessionNo: 1,
      startedAt: expect.any(String), endedAt: expect.any(String), durationSeconds: 0, complete: true,
    }]);
  });

  it('sessions_comeWithTheNewestFirst', async () => {
    await report('new', 'n1');
    await report('close', 'n2', { at: anHourAgo });
    await report('new', 'n3', { conn: '854', at: twoHoursAgo });
    await report('close', 'n4', { conn: '854', at: twoHoursAgo });
    expect((await listSessions(pool)).rows.map((row) => row.connId)).toEqual(['853', '854']);
  });

  it('sessions_filterByDeviceAndZone', async () => {
    await report('new', 'n1');
    await report('new', 'n2', { id: '123456789' });
    await report('new', 'n3', { zone: 'intern' });
    expect((await listSessions(pool, { rustdeskId: '123456789' })).rows.map((row) => row.rustdeskId)).toEqual(['123456789']);
    expect((await listSessions(pool, { zone: 'intern' })).rows.map((row) => row.zone)).toEqual(['intern']);
    // Without a filter every session of the list is there.
    expect((await listSessions(pool)).total).toBe(3);
  });

  it('sessions_filterByThePeriodTheyRanIn', async () => {
    await report('new', 'n1');
    await report('close', 'n2');
    await report('new', 'n3', { conn: '854', at: twoHoursAgo });
    await report('close', 'n4', { conn: '854', at: twoHoursAgo });
    const from = new Date(Date.now() - 90 * 60_000);
    const to = new Date(Date.now() + 60_000);
    // A period that holds the newer session only.
    const inside = await listSessions(pool, { from, to });
    expect(inside.rows.map((row) => row.connId)).toEqual(['853']);
    // A period before both: nothing.
    const before = await listSessions(pool, { from: new Date(Date.now() - 10 * 60_000), to: new Date(Date.now() - 5 * 60_000) });
    expect(before.total).toBe(0);
  });

  it('sessions_countTheWholeListAndItsFigures', async () => {
    // One session with an end, one still open, one without an end after a day.
    await report('new', 'n1');
    await report('close', 'n2');
    await report('new', 'n3', { conn: '854' });
    await report('new', 'n4', { conn: '855', at: new Date(Date.now() - 25 * 3_600_000).toISOString() });
    const page = await listSessions(pool);
    expect(page.summary.total).toBe(3);
    expect(page.summary.open).toBe(1);
    expect(page.summary.incomplete).toBe(1);
    expect(page.summary.durationSeconds).toBe(0);
  });

  it('sessions_nameTheDeviceAndItsCustomer', async () => {
    await device('234567890', 'BERLIN-CAD-01', 'Musterbau GmbH');
    await report('new', 'n1');
    const row = (await listSessions(pool)).rows[0];
    expect([row.hostname, row.tenantName]).toEqual(['BERLIN-CAD-01', 'Musterbau GmbH']);
  });

  it('sessions_readInPages', async () => {
    for (const conn of ['853', '854', '855']) {
      await report('new', `n${conn}`, { conn });
      await report('close', `c${conn}`, { conn });
    }
    const first = await listSessions(pool, { limit: 2 });
    expect([first.page, first.limit, first.total, first.rows.length]).toEqual([1, 2, 3, 2]);
    const second = await listSessions(pool, { limit: 2, page: 2 });
    expect([second.page, second.rows.length, second.total]).toEqual([2, 1, 3]);
  });
});
