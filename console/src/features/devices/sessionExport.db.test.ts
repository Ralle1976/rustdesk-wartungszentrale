import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { Client, type Pool } from 'pg';
import { startTestDb, testPool, type TestDb } from '../../../tests/db/testdb';
import { resetLedger } from '../../../tests/db/helpers';
import { FileAnchors } from '../ledger/anchors';
import { appendLedger, createAnchor } from '../ledger/ledger';
import { queryAuditLedger } from '../audit/service';
import { Refused } from '../auth/route';
import type { SignedIn } from '../auth/sessions';
import { eventKey } from './endpoints';
import { exportSessions } from './sessionExport';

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
  anchors = new FileAnchors(join(await mkdtemp(join(tmpdir(), 'wartungszentrale-sessions-export-')), 'ankers.jsonl'));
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

// A connection report as the endpoint stores it (endpoints.ts), with the clock of the server.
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

// The person in front of the export. Only the role and the name reach the file and the ledger.
const me = (role: string): SignedIn => ({ personId: 'p1', name: 'Anna Beispiel', role, sessionId: 's-1', verifiedAt: null });
const ctx = (): { pool: Pool; anchors: FileAnchors } => ({ pool, anchors });

describe('the export of the sessions', () => {
  it('sessionsExport_refusesTheRolesThatTakeNoFile', async () => {
    await report('new', 'n1');
    await expect(exportSessions(ctx(), me('technician'), {}, 'csv')).rejects.toBeInstanceOf(Refused);
    await expect(exportSessions(ctx(), me('observer'), {}, 'json')).rejects.toBeInstanceOf(Refused);
    // A refused export leaves no entry: nobody read anything.
    const queried = await queryAuditLedger(pool, { action: 'session_export' });
    expect(queried.entries).toHaveLength(0);
  });

  it('sessionsExport_handsTheCsvWithItsRowsAndItsLedgerEntry', async () => {
    await device('234567890', 'BERLIN-CAD-01', 'Musterbau GmbH');
    await report('new', 'n1');
    await report('close', 'n2');
    const exported = await exportSessions(ctx(), me('owner'), {}, 'csv');
    expect(exported.contentType).toBe('text/csv; charset=utf-8');
    expect(exported.exportedCount).toBe(1);
    expect(Number(exported.ledgerSeq)).toBeGreaterThan(0);
    expect(exported.body.charCodeAt(0)).toBe(0xfeff);
    expect(exported.body).toContain('Sitzung,Gerät,RustDesk-ID,Mandant,Zone');
    expect(exported.body).toContain('BERLIN-CAD-01');
    expect(exported.body).toContain('Musterbau GmbH');
    expect(exported.body).toContain('beendet');
    // The export itself stands in the chain, under the name of the one who read it.
    const queried = await queryAuditLedger(pool, { action: 'session_export' });
    expect(queried.entries).toHaveLength(1);
    expect(queried.entries[0].actor).toBe('Anna Beispiel');
    expect(queried.entries[0].payload).toMatchObject({ format: 'csv', row_count: 1 });
  });

  it('sessionsExport_handsTheJsonWithWhoReadIt', async () => {
    await report('new', 'n1');
    const exported = await exportSessions(ctx(), me('admin'), {}, 'json');
    expect(exported.contentType).toBe('application/json; charset=utf-8');
    expect(exported.filename).toMatch(/^wartungszentrale-sitzungen-.*\.json$/);
    const proof = JSON.parse(exported.body) as {
      exportedBy: { name: string; role: string };
      exportEntrySeq: string;
      count: number;
      summary: { total: number };
      sessions: { rustdeskId: string }[];
    };
    expect(proof.exportedBy).toEqual({ name: 'Anna Beispiel', role: 'admin' });
    expect(proof.exportEntrySeq).toBe(exported.ledgerSeq);
    expect(proof.count).toBe(1);
    expect(proof.summary.total).toBe(1);
    expect(proof.sessions[0]).toMatchObject({ rustdeskId: '234567890' });
  });

  it('sessionsExport_carriesTheFilterItWasReadWith', async () => {
    await device('234567890', 'BERLIN-CAD-01', 'Musterbau GmbH');
    await report('new', 'n1');
    await report('new', 'n2', { id: '123456789' });
    await report('new', 'n3', { zone: 'intern' });
    const byDevice = await exportSessions(ctx(), me('owner'), { rustdeskId: '123456789' }, 'csv');
    expect(byDevice.exportedCount).toBe(1);
    expect(byDevice.body).toContain('123456789');
    expect(byDevice.body).not.toContain('BERLIN-CAD-01');
    const byZone = await exportSessions(ctx(), me('owner'), { zone: 'intern' }, 'csv');
    expect(byZone.exportedCount).toBe(1);
    // The filter stands in the entry of the chain, so the reading says what it covered. The chain is
    // read newest first, so the zone export stands on top.
    const queried = await queryAuditLedger(pool, { action: 'session_export' });
    expect(queried.entries).toHaveLength(2);
    expect((queried.entries[0].payload as { filter: { zone: string | null } }).filter.zone).toBe('intern');
  });

  it('sessionsExport_takesTheWholeListUpToItsCap', async () => {
    // 105 sessions: one more than the reader of the page hands out at most, so the proof has to page
    // through the reader instead of taking one call.
    for (const conn of Array.from({ length: 105 }, (_, i) => String(853 + i))) {
      await report('new', `n${conn}`, { conn, at: twoHoursAgo });
      await report('close', `c${conn}`, { conn, at: twoHoursAgo });
    }
    // The proof reads one page at a time no more: a paging filter of the caller does not cut it, and
    // the clamp of the reader does not end the list at its page size either.
    const exported = await exportSessions(ctx(), me('owner'), { limit: 1 }, 'csv');
    expect(exported.exportedCount).toBe(105);
    expect(exported.body.split('\r\n').length).toBeGreaterThanOrEqual(107);
  });
});
