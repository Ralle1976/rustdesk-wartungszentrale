import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Client, type Pool } from 'pg';
import { GENESIS_HASH, entryHash, type ChainEntry } from './chain';
import { appendLedger, readHead, verifyLedger, type NewLedgerEntry } from './ledger';
import {
  INSERT, anchoredAt, emptyAnchor, noAnchors, refusedBy, resetLedger, sqlstate, threeEntries,
} from '../../../tests/db/helpers';
import { startTestDb, testPool, type TestDb } from '../../../tests/db/testdb';

// The anchor on the empty chain is valid for every chain that grows from there; these tests are
// not about the anchor (those follow in anchor.db.test.ts).
const anchors = anchoredAt(emptyAnchor);

let db!: TestDb;
let pool!: Pool;
let app!: Client;
let owner!: Client;

beforeAll(async () => {
  db = await startTestDb();
  // Room for 25 connections at once, so concurrentAppends_stayOneChain really runs in parallel.
  pool = testPool(db.appUrl, 25);
  app = new Client({ connectionString: db.appUrl });
  owner = new Client({ connectionString: db.ownerUrl });
  await app.connect();
  await owner.connect();
});

beforeEach(() => resetLedger(owner));

afterAll(async () => {
  // Also when ending a client fails: the cluster must stop, or it keeps the port from the next file.
  await Promise.allSettled([app?.end(), owner?.end(), pool?.end()]);
  await db?.stop();
});

const appendThree = async () => {
  for (const entry of threeEntries) await appendLedger(pool, entry, anchors);
};

describe('ledger', () => {
  it('emptyChain_hasGenesisHead', async () => {
    expect(await readHead(pool)).toEqual({ seq: 0n, hash: GENESIS_HASH, count: 0 });
    expect(await verifyLedger(pool)).toEqual({ ok: true, checked: 0 });
  });

  it('append_then_readHead', async () => {
    const appended: ChainEntry[] = [];
    for (const entry of threeEntries) appended.push(await appendLedger(pool, entry, anchors));
    const [first, second, third] = appended;
    const canonical = '{"device":"Büro-PC 💻","seconds":90}';
    expect(first).toEqual({ seq: 1n, hash: entryHash(1n, GENESIS_HASH, 'SESSION', canonical), prevHash: GENESIS_HASH, kind: 'SESSION', payloadCanonical: canonical });
    expect(second.prevHash).toBe(first.hash);
    expect(third.prevHash).toBe(second.hash);
    expect(await readHead(pool)).toEqual({ seq: 3n, hash: third.hash, count: 3 });
    // The database keeps the payload as jsonb next to the hashed text.
    const stored = await pool.query<{ nutzlast: unknown }>('SELECT nutzlast FROM public.ledger_entry WHERE seq = 1');
    expect(stored.rows[0].nutzlast).toEqual(threeEntries[0].payload);
  });

  it('append_storesTheCanonicalText', async () => {
    // The payload names its keys in another order than the canonical form.
    const appended = await appendLedger(pool, { kind: 'SESSION', payload: { seconds: 0, device: 'Laptop' } }, anchors);
    const canonical = '{"device":"Laptop","seconds":0}';
    expect(appended.payloadCanonical).toBe(canonical);
    const stored = await pool.query<{ nutzlast_canonical: string }>('SELECT nutzlast_canonical FROM public.ledger_entry WHERE seq = $1', [appended.seq.toString()]);
    expect(stored.rows[0].nutzlast_canonical).toBe(canonical);
  });

  it('verify_afterAppends', async () => {
    await appendThree();
    expect(await verifyLedger(pool)).toEqual({ ok: true, checked: 3 });
  });

  it('concurrentAppends_stayOneChain', async () => {
    const entries = Array.from({ length: 25 }, (_, index): NewLedgerEntry => ({ kind: 'SESSION', payload: { index } }));
    // All 25 appends ask for their connection before any of them gets one, so they really contend
    // for the lock; without the barrier a serial run would pass as well.
    let asked = 0;
    let allAsked!: () => void;
    const barrier = new Promise<void>((resolve) => { allAsked = resolve; });
    const gate = new Proxy(pool, {
      get(target, key) {
        if (key !== 'connect') return Reflect.get(target, key);
        return async () => {
          asked += 1;
          if (asked === entries.length) allAsked();
          await barrier;
          return target.connect();
        };
      },
    });
    // allSettled waits for every append, also when one is refused: none runs on into the next test.
    const settled = await Promise.allSettled(entries.map((entry) => appendLedger(gate, entry, anchors)));
    // All 25 arrived at the barrier, and all 25 went through; a refused one shows its reason here.
    expect(asked).toBe(entries.length);
    expect(settled.flatMap((result) => (result.status === 'rejected' ? [result.reason] : []))).toEqual([]);
    const chain = settled.flatMap((result) => (result.status === 'fulfilled' ? [result.value] : [])).sort((a, b) => Number(a.seq - b.seq));
    expect(chain.map((entry) => entry.seq)).toEqual(Array.from({ length: 25 }, (_, index) => BigInt(index + 1)));
    // Each entry links to the one with the previous number, the first to the empty chain.
    for (const [index, entry] of chain.entries()) {
      expect(entry.prevHash).toBe(index === 0 ? GENESIS_HASH : chain[index - 1].hash);
    }
    const head = await readHead(pool);
    expect(head).toMatchObject({ seq: 25n, count: 25 });
    expect(chain.find((entry) => entry.seq === head.seq)?.hash).toBe(head.hash);
    expect(await verifyLedger(pool)).toEqual({ ok: true, checked: 25 });
  });

  it('db_rejectsEntryOffTheChain', async () => {
    // Signed in as the application, straight into the table: one mistake per row.
    const rows = [
      { seq: '1', hash: 'f'.repeat(64), prev: GENESIS_HASH, kind: 'SESSION', text: '{}', refusal: 'hash does not match' },
      { seq: '1', hash: entryHash(1n, 'f'.repeat(64), 'SESSION', '{}'), prev: 'f'.repeat(64), kind: 'SESSION', text: '{}', refusal: 'predecessor hash does not match' },
      { seq: '2', hash: entryHash(2n, GENESIS_HASH, 'SESSION', '{}'), prev: GENESIS_HASH, kind: 'SESSION', text: '{}', refusal: 'seq 2 does not follow' },
      // Computed for SESSION and inserted as ADMIN: the kind is part of the hashed text.
      { seq: '1', hash: entryHash(1n, GENESIS_HASH, 'SESSION', '{}'), prev: GENESIS_HASH, kind: 'ADMIN', text: '{}', refusal: 'hash does not match' },
    ];
    for (const row of rows) {
      await expect(app.query(INSERT, [row.seq, row.hash, row.prev, row.kind, row.text])).rejects.toThrow(`ledger_entry: ${row.refusal}`);
    }
    expect(await readHead(pool)).toEqual({ seq: 0n, hash: GENESIS_HASH, count: 0 });
  });

  it('db_rejectsARowOnADamagedChain', async () => {
    await appendThree();
    // The owner removes a row behind the trigger's back and switches only the check trigger on again.
    await owner.query('ALTER TABLE public.ledger_entry DISABLE TRIGGER ledger_entry_immutable');
    await owner.query('DELETE FROM public.ledger_entry WHERE seq = 2');
    await owner.query('ALTER TABLE public.ledger_entry ENABLE TRIGGER ledger_entry_check');
    // Signed in as the application: a row that continues the head, with the right hash. Only the
    // number of rows shows the gap, and that is what refuses the row.
    const head = await readHead(pool);
    const refusal = await refusedBy(app.query(INSERT, ['4', entryHash(4n, head.hash, 'SESSION', '{}'), head.hash, 'SESSION', '{}']));
    expect(refusal).toMatchObject({ code: '23000', message: 'ledger_entry: chain is damaged, count 2 does not match head 3' });
    expect(await readHead(pool)).toMatchObject({ seq: 3n, count: 2 });
  });

  it('tempTable_cannotStandInForTheLedger', async () => {
    // TEMP is granted to the application for this attack only. One connection in the pool: the
    // append at the end runs on the session that holds the temporary table.
    const single = testPool(db.appUrl, 1);
    const { rows: [{ name }] } = await owner.query<{ name: string }>('SELECT current_database() AS name');
    await owner.query(`GRANT TEMP ON DATABASE "${name}" TO wartung_app`);
    try {
      const holder = await single.connect();
      try {
        // The columns of the real table, so that nothing in the shape of the table stops the attack.
        await holder.query(`CREATE TEMP TABLE ledger_entry (
          seq bigint PRIMARY KEY, hash text NOT NULL, hash_vorgaenger text NOT NULL,
          art text NOT NULL CHECK (art IN ('SESSION', 'ADMIN')), nutzlast_canonical text NOT NULL,
          nutzlast jsonb GENERATED ALWAYS AS (nutzlast_canonical::jsonb) STORED,
          erstellt_am timestamptz NOT NULL DEFAULT clock_timestamp())`);
        const forged = 'a'.repeat(64);
        // The forged head goes into the temporary table, named with its schema: the helper names the real one.
        await holder.query('INSERT INTO pg_temp.ledger_entry (seq, hash, hash_vorgaenger, art, nutzlast_canonical) VALUES ($1, $2, $3, $4, $5)',
          ['999', forged, GENESIS_HASH, 'SESSION', '{}']);
        // Valid against the forged head 999; the real table is empty.
        await expect(holder.query(INSERT, ['1000', entryHash(1000n, forged, 'SESSION', '{}'), forged, 'SESSION', '{}']))
          .rejects.toThrow('ledger_entry: seq 1000 does not follow');
      } finally {
        holder.release();
      }
      await appendLedger(single, threeEntries[0], noAnchors);
      expect(await readHead(pool)).toMatchObject({ seq: 1n, count: 1 });
    } finally {
      // Nested, so that TEMP is revoked also when ending the pool fails.
      try {
        await single.end();
      } finally {
        await owner.query(`REVOKE TEMP ON DATABASE "${name}" FROM wartung_app`);
      }
    }
  });

  it('appRole_cannotUpdateDeleteTruncate', async () => {
    await appendLedger(pool, threeEntries[0], anchors);
    expect(await sqlstate(app.query("UPDATE public.ledger_entry SET art = 'ADMIN' WHERE seq = 1"))).toBe('42501');
    expect(await sqlstate(app.query('DELETE FROM public.ledger_entry WHERE seq = 1'))).toBe('42501');
    expect(await sqlstate(app.query('TRUNCATE public.ledger_entry'))).toBe('42501');
    expect(await verifyLedger(pool)).toEqual({ ok: true, checked: 1 });
  });

  it('appRole_hasOnlySelectAndInsert', async () => {
    const privileges = await app.query<{ privilege: string; granted: boolean }>(`
      SELECT p AS privilege, has_table_privilege('wartung_app', 'public.ledger_entry', p) AS granted
      FROM unnest($1::text[]) AS p`,
      [['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER', 'MAINTAIN']]);
    expect(Object.fromEntries(privileges.rows.map((row): [string, boolean] => [row.privilege, row.granted]))).toEqual({
      SELECT: true, INSERT: true, UPDATE: false, DELETE: false, TRUNCATE: false,
      REFERENCES: false, TRIGGER: false, MAINTAIN: false,
    });
  });

  it('appRole_readsTheCounterAndCannotWriteIt', async () => {
    // The counter and the action list are the trigger's, not the application's (migration 20261210100000_ledger_counter):
    // the application reads them and cannot raise the count to cover a gap.
    const privileges = await app.query<{ table_name: string; privilege: string; granted: boolean }>(`
      SELECT t AS table_name, p AS privilege, has_table_privilege('wartung_app', 'public.' || t, p) AS granted
      FROM unnest($1::text[]) AS t, unnest($2::text[]) AS p`,
      [['ledger_counter', 'ledger_action_type'], ['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']]);
    expect(privileges.rows).toHaveLength(10);
    for (const row of privileges.rows) {
      expect(row.granted, `${row.table_name} ${row.privilege}`).toBe(row.privilege === 'SELECT');
    }
  });

  it('ownerChange_isDetected', async () => {
    await appendThree();
    await owner.query('ALTER TABLE public.ledger_entry DISABLE TRIGGER ledger_entry_immutable');
    await owner.query(`UPDATE public.ledger_entry SET nutzlast_canonical = '{"device":"niemals gesucht"}' WHERE seq = 2`);
    expect(await verifyLedger(pool)).toEqual({ ok: false, checked: 2, brokenSeq: 2n, reason: 'HASH' });
  });

  it('counterDrift_isDetected', async () => {
    await appendThree();
    // The two readings, the counter and the rows, must name the same length; the first row where they part is named.
    await owner.query('UPDATE public.ledger_counter SET row_count = 2 WHERE id = 1');
    expect(await verifyLedger(pool)).toMatchObject({ ok: false, checked: 3, brokenSeq: 3n, reason: 'GAP' });
    await owner.query('UPDATE public.ledger_counter SET row_count = 4 WHERE id = 1');
    expect(await verifyLedger(pool)).toMatchObject({ ok: false, checked: 3, brokenSeq: 4n, reason: 'GAP' });
  });

  it('ownerDeletion_isDetected', async () => {
    await appendThree();
    await owner.query('ALTER TABLE public.ledger_entry DISABLE TRIGGER ledger_entry_immutable');
    await owner.query('DELETE FROM public.ledger_entry WHERE seq = 2');
    // The row after the gap is the first one whose number does not fit.
    expect(await verifyLedger(pool)).toEqual({ ok: false, checked: 2, brokenSeq: 3n, reason: 'GAP' });
    // The head counts the rows: after the deletion the count is smaller than the last number.
    expect(await readHead(pool)).toMatchObject({ seq: 3n, count: 2 });
  });

  it('ownerTextNotInCanonicalForm_isDetected', async () => {
    // The trigger hashes the text it is given: two keys with the same name would verify without
    // the check of the canonical form.
    const text = '{"a":1,"a":2}';
    await owner.query(INSERT, ['1', entryHash(1n, GENESIS_HASH, 'SESSION', text), GENESIS_HASH, 'SESSION', text]);
    expect(await verifyLedger(pool)).toEqual({ ok: false, checked: 1, brokenSeq: 1n, reason: 'CANON' });
  });
});

describe('application pool', () => {
  it('appPool_signsInAsAppRole', async () => {
    process.env.APP_DATABASE_URL = db.appUrl;
    const { pool: application } = await import('../../lib/db');
    try {
      const role = await application.query<{ current_user: string }>('SELECT current_user');
      expect(role.rows[0].current_user).toBe('wartung_app');
    } finally {
      await application.end();
    }
  });

  it('appPool_setsItsLimitsOnTheServer', async () => {
    process.env.APP_DATABASE_URL = db.appUrl;
    const { createPool } = await import('../../lib/db');
    const application = createPool(db.appUrl);
    try {
      // What the server received when the connection was made, spelled as SHOW spells it.
      const settings = await application.query<{ application_name: string; statement_timeout: string; idle_in_transaction_session_timeout: string }>(`
        SELECT current_setting('application_name') AS application_name,
               current_setting('statement_timeout') AS statement_timeout,
               current_setting('idle_in_transaction_session_timeout') AS idle_in_transaction_session_timeout`);
      expect(settings.rows[0]).toEqual({
        application_name: 'wartungszentrale', statement_timeout: '30s', idle_in_transaction_session_timeout: '30s',
      });
    } finally {
      await application.end();
    }
  });
});
