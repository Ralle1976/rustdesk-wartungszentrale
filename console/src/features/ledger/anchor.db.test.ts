import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Client, Pool } from 'pg';
import { GENESIS_HASH } from './chain';
import {
  AnchorViolationError, appendLedger, checkAnchor, createAnchor, readHead,
  type AnchorSource, type NewLedgerEntry,
} from './ledger';
import {
  anchoredAt, append, emptyAnchor, noAnchors, refusedBy, resetLedger, rolledOut, threeEntries,
} from '../../../tests/db/helpers';
import { startTestDb, type TestDb } from '../../../tests/db/testdb';

let db!: TestDb;
let pool!: Pool;
let owner!: Client;

beforeAll(async () => {
  db = await startTestDb();
  pool = new Pool({ connectionString: db.appUrl });
  owner = new Client({ connectionString: db.ownerUrl });
  await owner.connect();
});

beforeEach(() => resetLedger(owner));

afterAll(async () => {
  // Also when ending a client fails: the cluster must stop, or it keeps the port from the next file.
  await Promise.allSettled([owner?.end(), pool?.end()]);
  await db?.stop();
});

// What became of a call when it settled, or 'waiting' when it had not settled after the given
// time. A call that waits for good would otherwise keep its client from every later test.
type Outcome = { refused: Error } | { appended: unknown } | 'waiting';
const outcomeWithin = (ms: number, call: Promise<unknown>): Promise<Outcome> => Promise.race([
  call.then(
    (value): Outcome => ({ appended: value }),
    (error: Error): Outcome => ({ refused: error }),
  ),
  new Promise<Outcome>((resolve) => {
    setTimeout(() => resolve('waiting'), ms);
  }),
]);

// The owner removes rows behind the trigger's back, as a restored backup or a repair would.
const ownerDeletes = async (where: string) => {
  await owner.query('ALTER TABLE public.ledger_entry DISABLE TRIGGER ledger_entry_immutable');
  await owner.query(`DELETE FROM public.ledger_entry WHERE ${where}`);
};

describe('append and the anchor', () => {
  it('append_refusesAgainstAnchor', async () => {
    const store = await rolledOut(pool);
    for (const entry of threeEntries) await append(pool, entry, store);
    // The owner rewinds the chain to its first entry, as a restored backup would.
    await ownerDeletes('seq > 1');
    const entry: NewLedgerEntry = { kind: 'SESSION', payload: { device: 'nach Wiederherstellung' } };
    const behind = await refusedBy(appendLedger(pool, entry, store));
    expect(behind).toMatchObject({ name: 'AnchorViolationError', comparison: 'behind', anchorSeq: 3n, headSeq: 1n });
    expect((await readHead(pool)).seq).toBe(1n);
    // Rewound, the chain grows again from the anchor on the empty chain, with other entries, ...
    await appendLedger(pool, entry, anchoredAt(emptyAnchor));
    await appendLedger(pool, { kind: 'SESSION', payload: { device: 'anders' } }, anchoredAt(emptyAnchor));
    // ... and the anchor made at 3 answers: this is not the chain it vouched for.
    const forked = await refusedBy(appendLedger(pool, entry, store));
    expect(forked).toBeInstanceOf(AnchorViolationError);
    expect((forked as AnchorViolationError).comparison).toBe('mismatch');
    expect(await readHead(pool)).toMatchObject({ seq: 3n, count: 3 });
  });

  it('append_refusesWhenARowBeforeTheAnchorIsMissing', async () => {
    for (const entry of threeEntries) await appendLedger(pool, entry, anchoredAt(emptyAnchor));
    const anchor = await createAnchor(pool, anchoredAt(emptyAnchor));
    await ownerDeletes('seq = 2');
    // The entry at the anchor is unchanged; only the number of rows shows that one before it is gone.
    const error = await refusedBy(appendLedger(pool, threeEntries[0], anchoredAt(anchor)));
    expect(error).toMatchObject({ name: 'AnchorViolationError', comparison: 'mismatch', anchorSeq: 3n, headSeq: 3n });
    expect(await readHead(pool)).toMatchObject({ seq: 3n, count: 2 });
  });

  it('append_refusesOnADamagedChain', async () => {
    // The anchor lies before the gap and stays valid there: the number of rows shows the damage.
    const store = await rolledOut(pool);
    for (const entry of threeEntries) await appendLedger(pool, entry, store);
    await ownerDeletes('seq = 2');
    const error = await refusedBy(appendLedger(pool, threeEntries[0], store));
    expect(error).toMatchObject({ name: 'LedgerDamagedError', headSeq: 3n, count: 2 });
    expect(await readHead(pool)).toMatchObject({ seq: 3n, count: 2 });
  });

  it('append_refusesWithoutAnAnchorOnAChainWithEntries', async () => {
    // On the empty chain a source without anchors is allowed.
    await appendLedger(pool, threeEntries[0], noAnchors);
    const error = await refusedBy(appendLedger(pool, threeEntries[1], noAnchors));
    expect(error).toMatchObject({ name: 'AnchorMissingError', headSeq: 1n });
    expect(await readHead(pool)).toMatchObject({ seq: 1n, count: 1 });
  });

  it('createAnchor_refusesAChainWithoutAnAnchor', async () => {
    await appendLedger(pool, threeEntries[0], noAnchors);
    await expect(createAnchor(pool, noAnchors)).rejects.toMatchObject({ name: 'AnchorMissingError', headSeq: 1n });
  });

  it('createAnchor_refusesAChainBehindItsAnchor', async () => {
    const store = await rolledOut(pool);
    for (const entry of threeEntries.slice(0, 2)) await append(pool, entry, store);
    // A restored backup: the chain ends before the anchor. A new anchor must not vouch for it.
    await ownerDeletes('seq > 1');
    await expect(createAnchor(pool, store)).rejects.toMatchObject({ name: 'AnchorViolationError', comparison: 'behind' });
  });

  it('createAnchor_refusesADamagedChain', async () => {
    const store = await rolledOut(pool);
    for (const entry of threeEntries) await appendLedger(pool, entry, store);
    await ownerDeletes('seq = 2');
    await expect(createAnchor(pool, store)).rejects.toMatchObject({ name: 'LedgerDamagedError', headSeq: 3n, count: 2 });
  });

  it('createAnchor_then_checkAnchor', async () => {
    const store = await rolledOut(pool);
    for (const entry of threeEntries) await append(pool, entry, store);
    const anchor = await createAnchor(pool, store);
    expect(anchor).toMatchObject({ seq: 3n, hash: (await readHead(pool)).hash, count: 3 });
    expect(anchor.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/);
    expect(await checkAnchor(pool, anchor)).toBe('ok');
    // More entries after the anchor leave it valid.
    await appendLedger(pool, { kind: 'SESSION', payload: { device: 'später' } }, anchoredAt(anchor));
    expect(await checkAnchor(pool, anchor)).toBe('ok');
    // The owner replaces the tail with other entries: the same number, a different entry.
    await ownerDeletes('seq > 2');
    await appendLedger(pool, { kind: 'SESSION', payload: { device: 'anders' } }, anchoredAt(emptyAnchor));
    expect(await checkAnchor(pool, anchor)).toBe('mismatch');
  });

  it('append_readsTheAnchorUnderTheLock', async () => {
    // A real source takes no connection from the pool that appends: it looks from a pool of its own.
    const observer = new Pool({ connectionString: db.appUrl, max: 1 });
    let held: number | undefined;
    const source: AnchorSource = {
      newest: async () => {
        const locks = await observer.query<{ n: number }>(`
          SELECT count(*)::int AS n FROM pg_locks WHERE classid::bigint = 20261125 AND objid::bigint = 1 AND granted`);
        held = locks.rows[0].n;
        return null;
      },
    };
    try {
      await appendLedger(pool, threeEntries[0], source);
      expect(held).toBe(1);
    } finally {
      await observer.end();
    }
  });

  it('append_givesUpWhenTheLockIsTaken', async () => {
    // The owner holds the lock of the appends in a transaction of its own, as a repair by hand would.
    await owner.query('BEGIN');
    await owner.query('SELECT pg_advisory_xact_lock(20261125, 1)');
    try {
      const outcome = await outcomeWithin(6_000, appendLedger(pool, threeEntries[0], noAnchors));
      // lock_timeout ends the wait with SQLSTATE 55P03; nothing is appended and the client is back.
      expect(outcome).toMatchObject({ refused: { code: '55P03' } });
      expect(await readHead(pool)).toEqual({ seq: 0n, hash: GENESIS_HASH, count: 0 });
      expect(pool.idleCount).toBe(pool.totalCount);
    } finally {
      await owner.query('ROLLBACK');
    }
  });

  it('append_givesUpWhenTheSourceDoesNotAnswer', async () => {
    // The source never answers. letGo() makes it fail instead, the only way this test ends a call
    // that waits for good: an answer could let the call go on and append.
    let letGo: ((error: Error) => void) | undefined;
    const source: AnchorSource = { newest: () => new Promise<null>((_, reject) => { letGo = reject; }) };
    try {
      const outcome = await outcomeWithin(6_000, appendLedger(pool, threeEntries[0], source));
      expect(outcome).toMatchObject({ refused: { name: 'AnchorSourceTimeoutError' } });
      expect(await readHead(pool)).toEqual({ seq: 0n, hash: GENESIS_HASH, count: 0 });
      expect(pool.idleCount).toBe(pool.totalCount);
    } finally {
      // After the refusal nothing waits for the source. On code without the limit this ends the
      // call by a failing source: no client, no lock and no row stay behind.
      letGo?.(new Error('the test is over'));
    }
  });

  it('createAnchor_givesUpWhenTheSourceDoesNotAnswer', async () => {
    // createAnchor takes no connection and no lock: a call that waits for good keeps nothing.
    const never: AnchorSource = { newest: () => new Promise<null>(() => undefined) };
    const outcome = await outcomeWithin(6_000, createAnchor(pool, never));
    expect(outcome).toMatchObject({ refused: { name: 'AnchorSourceTimeoutError' } });
  });
});
