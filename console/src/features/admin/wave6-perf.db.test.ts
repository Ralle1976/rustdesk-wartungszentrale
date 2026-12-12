import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { Client, type Pool, type PoolClient } from 'pg';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startTestDb, testPool, type TestDb } from '../../../tests/db/testdb';
import { Anchors, emptyAnchor, resetLedger } from '../../../tests/db/helpers';
import { appendLedger, verifyLedger } from '../ledger/ledger';
import { canonicalJson, entryHash, GENESIS_HASH, type LedgerKind } from '../ledger/chain';
import { assignDeviceBatch } from './deviceBatch';
import { listAdminDevices } from './devices';
import { queryAuditLedger } from '../audit/service';
import { exportAuditLedger } from '../audit/export';
import { readAddressChange, readDeviceDetail, readDeviceHistory } from '../devices/detail';
import { listSessions } from '../devices/sessions';
import { BATCH_MAX } from '../devices/assignRule';
import type { SignedIn } from '../auth/sessions';

// The measurement of stage 7 (AT-W6-22 at 100 000 entries, AT-W6-34 again at 1 000 000): a chain is seeded
// with real hashes, the batch of BATCH_MAX devices runs on the real path, a second connection writes during
// it, and every bound is timed with a warm-up and five runs where the slowest counts. Since E1 (option 1) the
// length of the chain stands in public.ledger_counter, which the trigger keeps: the chain is the one the gates
// must hold on, with its own migration and its own index.
let db!: TestDb;
let owner!: Client;
let pool!: Pool;
let writerPool!: Pool;
let prisma!: (typeof import('../../lib/prisma'))['prisma'];
let anchors!: Anchors;
let dir!: string;

beforeAll(async () => {
  db = await startTestDb();
  owner = new Client({ connectionString: db.ownerUrl });
  pool = testPool(db.appUrl, 10);
  writerPool = testPool(db.appUrl, 2);
  await owner.connect();
  process.env.APP_DATABASE_URL = db.appUrl;
  ({ prisma } = await import('../../lib/prisma'));
  dir = await mkdtemp(join(tmpdir(), 'wartungszentrale-wave6-perf-'));
  anchors = new Anchors();
  anchors.anchor = emptyAnchor; // the anchor of the rollout on the empty chain: valid for every chain after it
});

afterAll(async () => {
  await prisma?.$disconnect();
  await Promise.all([owner?.end(), pool?.end(), writerPool?.end()]);
  await db?.stop();
  await rm(dir, { recursive: true, force: true });
});

afterEach(() => {
  vi.restoreAllMocks();
});

const me = (): SignedIn => ({ personId: 'p1', name: 'Anna Beispiel', role: 'owner', sessionId: 's-1', verifiedAt: null });
const ctxAll = () => ({ prisma, pool, anchors }) as Parameters<typeof assignDeviceBatch>[0];
const ctxRead = () => ({ prisma, pool }) as Parameters<typeof listAdminDevices>[0];

// One line of the protocol: a warm-up, then five runs, the slowest counts (AT-W6-22).
const times = async (label: string, fn: () => Promise<unknown>, runs = 5): Promise<number[]> => {
  await fn();
  const list: number[] = [];
  for (let i = 0; i < runs; i += 1) {
    const t0 = performance.now();
    await fn();
    list.push(Math.round((performance.now() - t0) * 10) / 10);
  }
  console.info(`[wave6-perf] ${label}: ${list.join(' / ')} ms — langsamster ${Math.max(...list)} ms`);
  return list;
};

// The identity of the measured device: the row and the triple of its reports (wave 6, AT-W6-15).
const MEASURED_RID = '234567890';
const MEASURED_UUID = 'dXVpZC1nZW1hc3Nlbg==';
const MEASURED_ROW_ID = '9d2f6c3a-1b2c-4d5e-8f90-a1b2c3d4e5f6';
const EPOCH = Date.UTC(2026, 11, 1);

// The entry at a place of the chain, planned by its number: 1 000 reports of the measured device (one with a
// changed address), five administrative entries of the measured device, and the rest plain reports where
// every 2 000th one carries a changed address of another device.
const entryAt = (index: number, tenantId: string): { kind: LedgerKind; canonical: string } => {
  if (index <= 1000) {
    const changed = index === 500;
    const payload = {
      type: 'heartbeat',
      reported: { id: MEASURED_RID, uuid: MEASURED_UUID },
      observed: { zone: 'kunden', address_changed: changed ? 'true' : 'false', received_at: new Date(EPOCH + index * 1000).toISOString() },
    };
    return { kind: 'SESSION', canonical: canonicalJson(payload) };
  }
  if (index <= 1005) {
    const device = { id: MEASURED_ROW_ID, rustdesk_id: MEASURED_RID, device_uuid: MEASURED_UUID, zone: 'kunden' };
    const actor = { by: 'Anna Beispiel', by_id: 'p1', by_role: 'owner', os_user: null, verified_at: null };
    if (index <= 1003) {
      return { kind: 'ADMIN', canonical: canonicalJson({ type: 'device_assign', device, tenant: { id: tenantId, name: 'Haus A', kind: 'customer' }, ...actor }) };
    }
    return { kind: 'ADMIN', canonical: canonicalJson({ type: 'device_disable', device, ...actor }) };
  }
  const rid = String(234567891 + (index % 500));
  const changed = index % 2000 === 0;
  const other = changed ? 3000000 + index / 2000 : rid;
  const payload = {
    type: 'heartbeat',
    reported: { id: String(other), uuid: Buffer.from(`uuid-${other}`).toString('base64') },
    observed: { zone: 'kunden', address_changed: changed ? 'true' : 'false', received_at: new Date(EPOCH + index * 1000).toISOString() },
  };
  return { kind: 'SESSION', canonical: canonicalJson(payload) };
};

// The chain is seeded with real hashes (entryHash over the canonical payload), in one transaction with the
// per-row check trigger switched off: the trigger keeps the counter for every row and would make the bulk
// insert quadratic. The finished chain is genuine — the seed hands the counter and the action types to the
// trigger's own tables, every append after it goes through the re-enabled trigger, and verifyLedger checks
// the counter against the rows it reads.
const seedChain = async (total: number, tenantId: string): Promise<void> => {
  await owner.query('BEGIN');
  await owner.query('ALTER TABLE public.ledger_entry DISABLE TRIGGER ledger_entry_check');
  let prev = GENESIS_HASH;
  const chunk = 2000;
  for (let start = 1; start <= total; start += chunk) {
    const end = Math.min(start + chunk - 1, total);
    const params: unknown[] = [];
    let p = 0;
    const values: string[] = [];
    for (let i = start; i <= end; i += 1) {
      const { kind, canonical } = entryAt(i, tenantId);
      const hash = entryHash(BigInt(i), prev, kind, canonical);
      params.push(i, hash, prev, kind, canonical);
      values.push(`($${p * 5 + 1}, $${p * 5 + 2}, $${p * 5 + 3}, $${p * 5 + 4}, $${p * 5 + 5})`);
      p += 1;
      prev = hash;
    }
    await owner.query(
      `INSERT INTO public.ledger_entry (seq, hash, hash_vorgaenger, art, nutzlast_canonical) VALUES ${values.join(',')}`,
      params,
    );
  }
  // What the trigger would have kept row by row: the length and the types of the seeded chain.
  await owner.query('UPDATE public.ledger_counter SET row_count = $1 WHERE id = 1', [total]);
  await owner.query(
    `INSERT INTO public.ledger_action_type (type)
     SELECT DISTINCT nutzlast->>'type' FROM public.ledger_entry WHERE nutzlast->>'type' IS NOT NULL
     ON CONFLICT (type) DO NOTHING`,
  );
  await owner.query('ALTER TABLE public.ledger_entry ENABLE TRIGGER ledger_entry_check');
  await owner.query('COMMIT');
};

// Rows of the devices and the tenant of a phase: BATCH_MAX waiting devices for the batch, and the measured
// device itself, waiting, of the customer zone.
const seedRows = async (): Promise<{ tenantId: string; batchIds: string[] }> => {
  const tenantId = (await owner.query<{ id: string }>(
    `INSERT INTO public.tenant (kind, name, contract_status) VALUES ('customer', 'Haus A', 'active') RETURNING id`,
  )).rows[0].id;
  const ids: string[] = [];
  for (let i = 0; i < BATCH_MAX; i += 50) {
    const slice = Array.from({ length: Math.min(50, BATCH_MAX - i) }, (_, k) => i + k);
    const params: unknown[] = [];
    const values = slice.map((k, r) => {
      const rid = 234567891 + i + k;
      params.push(String(rid), Buffer.from(`uuid-${rid}`).toString('base64'), `PC-${rid}`);
      const b = r * 3;
      return `($${b + 1}, $${b + 2}, 'kunden', 'pending', NULL, $${b + 3}, now() - interval '1 day')`;
    });
    const { rows } = await owner.query<{ id: string }>(
      `INSERT INTO public.device (rustdesk_id, device_uuid, zone, state, tenant_id, hostname, first_seen_at)
       VALUES ${values.join(',')} RETURNING id`,
      params,
    );
    ids.push(...rows.map((row) => row.id));
  }
  await owner.query(
    `INSERT INTO public.device (id, rustdesk_id, device_uuid, zone, state, tenant_id, hostname, first_seen_at)
     VALUES ($1, $2, $3, 'kunden', 'pending', NULL, 'Rechner M', now() - interval '30 days')`,
    [MEASURED_ROW_ID, MEASURED_RID, MEASURED_UUID],
  );
  return { tenantId, batchIds: ids };
};

const phaseReset = async (): Promise<void> => {
  await resetLedger(owner);
  await owner.query('TRUNCATE device');
  await owner.query("DELETE FROM public.tenant WHERE kind = 'customer'");
};

// The second connection (AT-W6-22 d): it appends reports while the batch runs. None of its appends may take
// longer than a second, and none may be answered with LEDGER_BUSY (the lock timeout, SQLSTATE 55P03).
const writerStats = { maxMs: 0, failures: [] as string[], count: 0 };

const startWriter = () => {
  let running = true;
  const write = async (): Promise<void> => {
    while (running) {
      const t0 = performance.now();
      try {
        await appendLedger(writerPool, {
          kind: 'SESSION',
          payload: {
            type: 'heartbeat',
            reported: { id: '999999999', uuid: Buffer.from('uuid-schreiber').toString('base64') },
            observed: { zone: 'kunden', address_changed: 'false', received_at: new Date().toISOString() },
          },
        }, anchors);
        writerStats.maxMs = Math.max(writerStats.maxMs, performance.now() - t0);
        writerStats.count += 1;
      } catch (error) {
        const code = (error as { code?: string }).code ?? 'ERR';
        writerStats.failures.push(`${code}: ${(error as Error).message.slice(0, 120)}`);
        if (writerStats.failures.length > 5) running = false;
      }
    }
  };
  const done = write();
  return { stop: async () => { running = false; await done; } };
};

// One batch run (AT-W6-22 a): BATCH_MAX waiting devices on the real path, timed, with the writer beside it,
// and the protocol checks the result afterwards.
const runBatchOnce = async (tenantId: string, batchIds: string[]): Promise<number> => {
  await owner.query(`UPDATE public.device SET state = 'pending', tenant_id = NULL WHERE id = ANY($1::uuid[])`, [batchIds]);
  const writer = startWriter();
  const t0 = performance.now();
  const outcome = await assignDeviceBatch(ctxAll(), me(), { tenantId, deviceIds: batchIds });
  const ms = performance.now() - t0;
  await writer.stop();
  expect(outcome.summary.assigned).toBe(BATCH_MAX);
  const entries = (await pool.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM public.ledger_entry WHERE nutzlast->'batch'->>'id' = $1`,
    [outcome.batchId],
  )).rows[0].n;
  expect(entries).toBe(BATCH_MAX);
  const moved = (await pool.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM public.device WHERE id = ANY($1::uuid[]) AND state = 'active' AND tenant_id = $2`,
    [batchIds, tenantId],
  )).rows[0].n;
  expect(moved).toBe(BATCH_MAX);
  expect(outcome.summary).toMatchObject({ requested: BATCH_MAX, unique: BATCH_MAX, refused: 0, conflict: 0, ledgerFailed: 0, updateFailed: 0, notAttempted: 0 });
  return ms;
};

// One measurement phase: reset, seed a chain of the given length, then measure everything of AT-W6-22 a-c.
type PhaseTimes = { headCount: number; batchMax: number; batchTimes: number[]; batchAloneMs: number; detailTimes: number[]; listTimes: number[]; auditTimes: number[]; exportTimes: number[] };

const runPhase = async (total: number): Promise<PhaseTimes> => {
  await phaseReset();
  const { tenantId, batchIds } = await seedRows();
  await seedChain(total, tenantId);
  await owner.query('VACUUM ANALYZE public.ledger_entry');
  await db.checkpoint();

  const head = (await pool.query<{ seq: string }>('SELECT seq FROM public.ledger_entry ORDER BY seq DESC LIMIT 1')).rows[0];
  console.info(`[wave6-perf] Kette von ${total} Einträgen geseedet, Kopf seq=${head.seq}`);

  // (a) the batch of BATCH_MAX devices, warm-up and five runs, with the writer beside it.
  const batchTimes: number[] = [];
  const warmMs = await runBatchOnce(tenantId, batchIds);
  console.info(`[wave6-perf] Batch Aufwärmlauf: ${Math.round(warmMs * 10) / 10} ms`);
  for (let i = 0; i < 5; i += 1) batchTimes.push(await runBatchOnce(tenantId, batchIds));
  const batchMax = Math.max(...batchTimes);
  console.info(`[wave6-perf] Batch ${BATCH_MAX} Geräte: ${batchTimes.join(' / ')} ms — langsamster ${batchMax} ms (Grenze 2000 ms)`);

  // For the protocol: the same batch without the second connection — it shows the share of the
  // writer and the cost of one append on this chain.
  await owner.query(`UPDATE public.device SET state = 'pending', tenant_id = NULL WHERE id = ANY($1::uuid[])`, [batchIds]);
  const tAlone = performance.now();
  const alone = await assignDeviceBatch(ctxAll(), me(), { tenantId, deviceIds: batchIds });
  const batchAloneMs = performance.now() - tAlone;
  expect(alone.summary.assigned).toBe(BATCH_MAX);
  console.info(`[wave6-perf] Batch ohne Writer: ${Math.round(batchAloneMs * 10) / 10} ms`);

  // (b) the read path of the detail page and the list of /geraete, both without a filter.
  const triple = { rustdeskId: MEASURED_RID, deviceUuid: MEASURED_UUID, zone: 'kunden' as const };
  const detailTimes = await times('Detailseite (Lesepfad gesamt)', async () => {
    const device = await readDeviceDetail({ prisma } as Parameters<typeof readDeviceDetail>[0], MEASURED_ROW_ID);
    const [history, address, sessions] = await Promise.all([
      readDeviceHistory(pool, MEASURED_ROW_ID, 25),
      readAddressChange(pool, triple),
      listSessions(pool, { rustdeskId: MEASURED_RID, zone: 'kunden', deviceUuid: MEASURED_UUID, limit: 10 }),
    ]);
    expect(device?.id).toBe(MEASURED_ROW_ID);
    expect(address.changed).toBe(true);
    expect(history.length).toBe(5);
    expect(sessions.rows.length).toBe(0);
  });
  const listTimes = await times('Liste /geraete', () => listAdminDevices(ctxRead(), new Date()));

  // (c) the effect rule on the same chain: audit page of 25, audit export of 500 rows.
  const auditTimes = await times('Audit-Liste 25 Einträge', () => queryAuditLedger(pool, { limit: 25 }));
  const exportTimes = await times('Audit-Export 500 Zeilen', async () => {
    const out = await exportAuditLedger({ pool, anchors } as Parameters<typeof exportAuditLedger>[0], me(), { limit: 500 }, 'csv');
    expect(out.exportedCount).toBe(500);
  });

  // The whole chain is checked once per phase — including every entry the batch, the writer and the
  // export appended. The number of the checked rows comes from the head itself.
  const headCount = Number((await pool.query<{ count: string }>('SELECT COUNT(*) AS count FROM public.ledger_entry')).rows[0].count);
  const check = await verifyLedger(pool);
  expect(check).toEqual({ ok: true, checked: headCount });

  // The bounds are asserted by the gate tests themselves, after every number has been printed:
  // a failed gate must not swallow the rest of the protocol.
  return { headCount, batchMax, batchTimes, batchAloneMs, detailTimes, listTimes, auditTimes, exportTimes };
};


// The pool double of the pause test (AT-W6-22, DB part): every client it hands out counts the COMMITs it
// answers and holds the batch when the COMMIT of the target device returns — exactly between two devices.
// While the batch waits, the test asks pg_locks for the advisory chain lock.
const pauseAfterCommit = (target: number): { paused: () => boolean; release: () => void } => {
  let commits = 0;
  let hit = false;
  let release: (() => void) | null = null;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const realConnect = pool.connect.bind(pool);
  vi.spyOn(pool, 'connect').mockImplementation(async () => {
    const client = await realConnect();
    const wrapped = {
      query: async (text: unknown, values?: unknown[]) => {
        const result = await client.query(text as never, values as never);
        const t = typeof text === 'string' ? text : (text as { text?: string }).text ?? '';
        if (t.trim() === 'COMMIT') {
          commits += 1;
          if (commits === target) { hit = true; await gate; }
        }
        return result;
      },
      release: (d?: boolean) => client.release(d),
    };
    return wrapped as unknown as PoolClient;
  });
  return {
    paused: () => hit,
    release: () => { if (release) release(); },
  };
};

describe('stage 7 measurement (AT-W6-22/34)', () => {
  it('pause_theChainLockIsHeldForNoDeviceBeyondItsOwnAppend', async () => {
    const { tenantId, batchIds } = await seedRows();
    const pause = pauseAfterCommit(50);
    const run = assignDeviceBatch(ctxAll(), me(), { tenantId, deviceIds: batchIds });
    const started = Date.now();
    while (!pause.paused() && Date.now() - started < 30000) await new Promise((r) => setTimeout(r, 10));
    expect(pause.paused()).toBe(true);
    const inPause = (await owner.query<{ classid: string; objid: string }>(
      `SELECT classid, objid FROM pg_locks WHERE locktype = 'advisory' AND classid = 20261125 AND objid = 1`,
    )).rows;
    expect(inPause).toEqual([]);
    pause.release();
    const outcome = await run;
    expect(outcome.summary.assigned).toBe(BATCH_MAX);
    expect((await owner.query<{ classid: string; objid: string }>(
      `SELECT classid, objid FROM pg_locks WHERE locktype = 'advisory' AND classid = 20261125 AND objid = 1`,
    )).rows).toEqual([]);
  });

  it('gate_theMeasurementAt100000Entries', { timeout: 420_000 }, async () => {
    writerStats.maxMs = 0;
    writerStats.count = 0;
    writerStats.failures = [];
    const phase = await runPhase(100_000);
    console.info(`[wave6-perf] Schreiber: ${writerStats.count} Einträge, langsamster ${Math.round(writerStats.maxMs * 10) / 10} ms, Fehler ${writerStats.failures.length} (Grenze 1000 ms / 0)`);
    console.info(`[wave6-perf] Batch ohne Writer: ${Math.round(phase.batchAloneMs * 10) / 10} ms`);
    // Every number stands above, then the bounds speak (AT-W6-22): the batch decides the gate.
    expect(writerStats.failures).toEqual([]);
    expect(writerStats.maxMs).toBeLessThanOrEqual(1000);
    expect(phase.batchMax).toBeLessThanOrEqual(2000);
    expect(Math.max(...phase.detailTimes)).toBeLessThanOrEqual(500);
    expect(Math.max(...phase.listTimes)).toBeLessThanOrEqual(1000);
    expect(Math.max(...phase.auditTimes)).toBeLessThanOrEqual(1000);
    expect(Math.max(...phase.exportTimes)).toBeLessThanOrEqual(2000);
  });


  it('gate_theMeasurementAt1000000Entries', { timeout: 1_800_000 }, async () => {
    // Reset of the writer statistics of the 100k phase: the 1M phase counts only itself.
    writerStats.maxMs = 0;
    writerStats.count = 0;
    writerStats.failures = [];
    const phase = await runPhase(1_000_000);
    console.info(`[wave6-perf] Schreiber: ${writerStats.count} Eintraege, langsamster ${Math.round(writerStats.maxMs * 10) / 10} ms, Fehler ${writerStats.failures.length} (Grenze 1000 ms / 0)`);
    console.info(`[wave6-perf] Batch ohne Writer: ${Math.round(phase.batchAloneMs * 10) / 10} ms`);
    expect(writerStats.failures).toEqual([]);
    expect(writerStats.maxMs).toBeLessThanOrEqual(1000);
    expect(phase.batchMax).toBeLessThanOrEqual(2000);
    expect(Math.max(...phase.detailTimes)).toBeLessThanOrEqual(500);
    expect(Math.max(...phase.listTimes)).toBeLessThanOrEqual(1000);
    expect(Math.max(...phase.auditTimes)).toBeLessThanOrEqual(1000);
    expect(Math.max(...phase.exportTimes)).toBeLessThanOrEqual(2000);
  });
  it('diag_whereTheBatchTimeGoes', { timeout: 300_000 }, async () => {
    await phaseReset();
    const { tenantId } = await seedRows();
    await seedChain(100_000, tenantId);
    await owner.query('VACUUM ANALYZE public.ledger_entry');

    // The plan of the head reading of E1: the counter row and two index lookups, whatever the chain holds.
    const plan = (await pool.query(`EXPLAIN (ANALYZE, BUFFERS)
      SELECT (SELECT row_count FROM public.ledger_counter WHERE id = 1) AS count,
             (SELECT seq FROM public.ledger_entry ORDER BY seq DESC LIMIT 1) AS seq,
             (SELECT hash FROM public.ledger_entry ORDER BY seq DESC LIMIT 1) AS hash`)).rows
      .map((r) => Object.values(r)[0]).join('\n');
    console.info(`[wave6-diag] readHead-Plan:\n${plan}`);

    for (const name of ['shared_buffers', 'synchronous_commit', 'fsync', 'autovacuum']) {
      const row = (await pool.query(`SELECT setting FROM pg_settings WHERE name = $1`, [name])).rows[0];
      console.info(`[wave6-diag] ${name} = ${row?.setting ?? '?'}`);
    }

    const tHead = performance.now();
    await pool.query(`SELECT (SELECT row_count FROM public.ledger_counter WHERE id = 1) AS count,
                             (SELECT seq FROM public.ledger_entry ORDER BY seq DESC LIMIT 1) AS seq`);
    console.info(`[wave6-diag] readHead: ${(performance.now() - tHead).toFixed(1)} ms`);

    // The complete chain once, for the protocol: what the counter saves per append, the verification pays once.
    const tCount = performance.now();
    await pool.query('SELECT COUNT(*) FROM public.ledger_entry');
    console.info(`[wave6-diag] COUNT(*) Vergleichswert (nicht mehr im Append-Pfad): ${(performance.now() - tCount).toFixed(1)} ms`);

    const tAppend = performance.now();
    await appendLedger(pool, { kind: 'SESSION', payload: { type: 'heartbeat', reported: { id: '1', uuid: 'diagram' }, observed: { zone: 'kunden', address_changed: 'false', received_at: new Date().toISOString() } } }, anchors);
    console.info(`[wave6-diag] appendLedger ohne Writer: ${(performance.now() - tAppend).toFixed(1)} ms`);
  });
});
