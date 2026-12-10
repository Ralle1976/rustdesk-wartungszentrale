import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client, type Pool } from 'pg';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startTestDb, testPool, type TestDb } from '../../../tests/db/testdb';
import { Anchors, emptyAnchor, resetLedger } from '../../../tests/db/helpers';
import { verifyLedger } from '../ledger/ledger';
import { canonicalJson, entryHash, GENESIS_HASH, type LedgerKind } from '../ledger/chain';
import { unassignDeviceTenant } from '../admin/deviceUnassign';
import { deviceHasConnectionEvidence } from './unassignRule';
import type { SignedIn } from '../auth/sessions';

// The measurement of the chain guard (AT-W7-28, blueprint §4.2): a chain is seeded with real hashes and a
// realistic connection share (every fifth entry a connection report of other devices), the guard is asked
// for a device that holds no connection entry, and its search is timed with a warm-up and five runs where
// the slowest counts. The partial index ledger_entry_connection serves the first two clauses, so the cost
// grows with the connection share of the chain and not with the chain itself. The bound of each size is
// stated in the test like wave 6 does it (docs/proof/wave-6/), and a fall from the bound names the lost
// index: the way out is an owner decision (an expression index over the triple), never a silent change.
let db!: TestDb;
let owner!: Client;
let pool!: Pool;
let prisma!: (typeof import('../../lib/prisma'))['prisma'];
let anchors!: Anchors;
let dir!: string;

beforeAll(async () => {
  db = await startTestDb();
  owner = new Client({ connectionString: db.ownerUrl });
  pool = testPool(db.appUrl, 10);
  await owner.connect();
  process.env.APP_DATABASE_URL = db.appUrl;
  ({ prisma } = await import('../../lib/prisma'));
  dir = await mkdtemp(join(tmpdir(), 'wartungszentrale-unassign-perf-'));
  anchors = new Anchors();
  anchors.anchor = emptyAnchor; // the anchor of the rollout on the empty chain: valid for every chain after it
});

afterAll(async () => {
  await prisma?.$disconnect();
  await Promise.all([owner?.end(), pool?.end()]);
  await db?.stop();
  await rm(dir, { recursive: true, force: true });
});

const me = (): SignedIn => ({ personId: 'p1', name: 'Anna Beispiel', role: 'owner', sessionId: 's-1', verifiedAt: null });
const ctx = () => ({ prisma, pool, anchors }) as Parameters<typeof unassignDeviceTenant>[0];

// One line of the protocol: a warm-up, then five runs, the slowest counts.
const times = async (label: string, fn: () => Promise<unknown>, runs = 5): Promise<number[]> => {
  await fn();
  const list: number[] = [];
  for (let i = 0; i < runs; i += 1) {
    const t0 = performance.now();
    await fn();
    list.push(Math.round((performance.now() - t0) * 10) / 10);
  }
  console.info(`[unassign-perf] ${label}: ${list.join(' / ')} ms — langsamster ${Math.max(...list)} ms`);
  return list;
};

// The device that is measured holds no connection entry: the guard must walk every candidate, the worst case.
const MEASURED_RID = '234567890';
const MEASURED_UUID = 'dXVpZC1nZW1hc3Nlbg==';
const MEASURED_ROW_ID = '9d2f6c3a-1b2c-4d5e-8f90-a1b2c3d4e5f6';
// The control device holds one connection entry at the head of the chain: the same question answered with yes.
const CONTROL_RID = '234560000';
const CONTROL_UUID = 'dXVpZC1rb250cm9sbGU=';
const CONTROL_ROW_ID = '9d2f6c3a-1b2c-4d5e-8f90-a1b2c3d4e5f7';
const EPOCH = Date.UTC(2026, 11, 1);

// The nonce in the form the client sends: twelve hex digits in the tail of a UUID.
const nonceAt = (index: number): string =>
  `00000000-0000-4000-8000-${index.toString(16).padStart(12, '0')}`;

// The entry at a place of the chain: one connection report of the control device at the head, and for the
// rest a fifth of the entries are connection reports (every tenth a new, every fifth a close) and the others
// are plain heartbeats, all of other devices. None of them names the measured device.
const entryAt = (index: number): { kind: LedgerKind; canonical: string } => {
  if (index === 1) {
    const payload = {
      type: 'connection',
      reported: { id: CONTROL_RID, uuid: CONTROL_UUID, session_id: '0', nonce: nonceAt(1), action: 'new', conn_id: '1' },
      observed: { zone: 'kunden', received_at: new Date(EPOCH).toISOString(), device_state: 'active', address_tag: 'anfang', address_changed: 'false' },
    };
    return { kind: 'SESSION', canonical: canonicalJson(payload) };
  }
  const rid = String(234567891 + (index % 500));
  const uuid = Buffer.from(`uuid-${rid}`).toString('base64');
  const at = new Date(EPOCH + index * 1000).toISOString();
  if (index % 10 === 0) {
    const payload = {
      type: 'connection',
      reported: { id: rid, uuid, session_id: '0', nonce: nonceAt(index), action: 'new', conn_id: String(index) },
      observed: { zone: 'kunden', received_at: at, device_state: 'active', address_tag: 'anfang', address_changed: 'false' },
    };
    return { kind: 'SESSION', canonical: canonicalJson(payload) };
  }
  if (index % 5 === 0) {
    const payload = {
      type: 'connection',
      reported: { id: rid, uuid, session_id: '0', nonce: nonceAt(index), action: 'close', conn_id: String(index - 1) },
      observed: { zone: 'kunden', received_at: at, device_state: 'active', address_tag: 'anfang', address_changed: 'false' },
    };
    return { kind: 'SESSION', canonical: canonicalJson(payload) };
  }
  const payload = {
    type: 'heartbeat',
    reported: { id: rid, uuid },
    observed: { zone: 'kunden', received_at: at, address_changed: 'false' },
  };
  return { kind: 'SESSION', canonical: canonicalJson(payload) };
};

// The chain is seeded with real hashes (entryHash over the canonical payload), in one transaction with the
// per-row check trigger switched off: the trigger keeps the counter for every row and would make the bulk
// insert quadratic. The finished chain is genuine — the counter and the action types are handed to the
// trigger's own tables, and verifyLedger checks the counter against the rows it reads.
const seedChain = async (total: number): Promise<void> => {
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
      const { kind, canonical } = entryAt(i);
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

// The two rows of the phase: the measured device and the control device, both assigned and active.
const seedRows = async (): Promise<string> => {
  const tenantId = (await owner.query<{ id: string }>(
    `INSERT INTO public.tenant (kind, name, contract_status) VALUES ('customer', 'Haus A', 'active') RETURNING id`,
  )).rows[0].id;
  await owner.query(
    `INSERT INTO public.device (id, rustdesk_id, device_uuid, zone, state, tenant_id, hostname, first_seen_at)
     VALUES ($1, $2, $3, 'kunden', 'active', $4, 'Rechner M', now() - interval '30 days'),
            ($5, $6, $7, 'kunden', 'active', $4, 'Rechner K', now() - interval '30 days')`,
    [MEASURED_ROW_ID, MEASURED_RID, MEASURED_UUID, tenantId, CONTROL_ROW_ID, CONTROL_RID, CONTROL_UUID],
  );
  return tenantId;
};

const phaseReset = async (): Promise<void> => {
  await resetLedger(owner);
  await owner.query('TRUNCATE device');
  await owner.query("DELETE FROM public.tenant WHERE kind = 'customer'");
};

describe('the measurement of the chain guard (AT-W7-28)', () => {
  it('gate_theGuardAt100000Entries', { timeout: 420_000 }, async () => {
    await phaseReset();
    const tenantId = await seedRows();
    await seedChain(100_000);
    await owner.query('VACUUM ANALYZE public.ledger_entry');
    await verifyLedger(pool);
    const head = (await pool.query<{ seq: string }>('SELECT seq FROM public.ledger_entry ORDER BY seq DESC LIMIT 1')).rows[0];
    console.info(`[unassign-perf] Kette von 100 000 Einträgen geseedet, Kopf seq=${head.seq}`);

    const measured = { rustdesk_id: MEASURED_RID, device_uuid: MEASURED_UUID, zone: 'kunden' };
    const guardTimes = await times('Wächter ohne Nachweis (worst case)', () => deviceHasConnectionEvidence(pool, measured));
    expect(await deviceHasConnectionEvidence(pool, measured)).toBe(false);
    // The control answers yes: the same search, but it ends at the head of the chain.
    const control = { rustdesk_id: CONTROL_RID, device_uuid: CONTROL_UUID, zone: 'kunden' };
    expect(await deviceHasConnectionEvidence(pool, control)).toBe(true);
    await times('Wächter mit Nachweis am Kettenanfang', () => deviceHasConnectionEvidence(pool, control));

    // The whole step on this chain, informative: the guard, the entry and the row change together.
    const t0 = performance.now();
    const result = await unassignDeviceTenant(ctx(), me(), { deviceId: MEASURED_ROW_ID });
    const wholeMs = Math.round((performance.now() - t0) * 10) / 10;
    expect(result.state).toBe('pending');
    await owner.query('UPDATE public.device SET state = $1, tenant_id = $2 WHERE id = $3', ['active', tenantId, MEASURED_ROW_ID]);
    console.info(`[unassign-perf] Ganzer Rücknahme-Schritt: ${wholeMs} ms (Wächter + Eintrag + Zeilenwechsel)`);

    // The bound of this disk class stands here (AT-W7-28): a fall names the lost partial index.
    expect(Math.max(...guardTimes)).toBeLessThanOrEqual(300);
  });

  it('gate_theGuardAt1000000Entries', { timeout: 1_800_000 }, async () => {
    await phaseReset();
    const tenantId = await seedRows();
    await seedChain(1_000_000);
    await owner.query('VACUUM ANALYZE public.ledger_entry');
    await verifyLedger(pool);
    const head = (await pool.query<{ seq: string }>('SELECT seq FROM public.ledger_entry ORDER BY seq DESC LIMIT 1')).rows[0];
    console.info(`[unassign-perf] Kette von 1 000 000 Einträgen geseedet, Kopf seq=${head.seq}`);

    const measured = { rustdesk_id: MEASURED_RID, device_uuid: MEASURED_UUID, zone: 'kunden' };
    const guardTimes = await times('Wächter ohne Nachweis (worst case)', () => deviceHasConnectionEvidence(pool, measured));
    expect(await deviceHasConnectionEvidence(pool, measured)).toBe(false);
    const control = { rustdesk_id: CONTROL_RID, device_uuid: CONTROL_UUID, zone: 'kunden' };
    expect(await deviceHasConnectionEvidence(pool, control)).toBe(true);
    await times('Wächter mit Nachweis am Kettenanfang', () => deviceHasConnectionEvidence(pool, control));

    const t0 = performance.now();
    const result = await unassignDeviceTenant(ctx(), me(), { deviceId: MEASURED_ROW_ID });
    const wholeMs = Math.round((performance.now() - t0) * 10) / 10;
    expect(result.state).toBe('pending');
    await owner.query('UPDATE public.device SET state = $1, tenant_id = $2 WHERE id = $3', ['active', tenantId, MEASURED_ROW_ID]);
    console.info(`[unassign-perf] Ganzer Rücknahme-Schritt: ${wholeMs} ms (Wächter + Eintrag + Zeilenwechsel)`);

    // The bound of this disk class stands here (AT-W7-28): a fall names the lost partial index.
    expect(Math.max(...guardTimes)).toBeLessThanOrEqual(800);
  });
});
