import type { Pool, PoolClient, QueryResult, QueryResultRow } from 'pg';
import { GENESIS_HASH, canonicalJson, entryHash, verifyChain, type ChainCheck, type ChainEntry, type LedgerKind } from './chain';
import { compareAnchor, isAnchor, type Anchor, type AnchorComparison } from './anchor';

export type NewLedgerEntry = { kind: LedgerKind; payload: unknown };
export type LedgerHead = { seq: bigint; hash: string; count: number };
export type Queryable = Pick<Pool, 'query'> | Pick<PoolClient, 'query'>;

// The newest anchor, kept outside the database (its storage follows in stage 2D). There is
// deliberately no way to append without a source: without an anchor a replaced tail is invisible.
// Contract of newest(), which every source must keep:
// - It answers the anchor with the highest number, and null only when there is no anchor at all.
// - It throws when anchors exist but cannot be read (a broken file, a missing key): that state
//   must not pass as "no anchor".
// - It takes no connection from the application pool. It runs under the lock, and ten appends
//   would otherwise wait for an eleventh connection that never comes; a source connects on its own.
// - It returns within a fixed time limit that the caller can rely on. The limit belongs to the
//   source: every source documents its limit in milliseconds and keeps it below ANCHOR_TIMEOUT_MS.
export type AnchorSource = { newest(): Promise<Anchor | null> };

// The same key as in the trigger ledger_entry_check (prisma/migrations/20261125120000_ledger).
const LOCK = 'SELECT pg_advisory_xact_lock(20261125, 1)';
const ENTRY_COLUMNS = 'seq, hash, hash_vorgaenger, art, nutzlast_canonical';

// An append waits no longer than this for the lock (a repair by hand that forgot its transaction,
// for example) and for the answer of the anchor source; a new anchor waits as long for the answer.
// Without the limits every later append would wait for good, each with a connection of the pool.
export const LOCK_TIMEOUT_MS = 5000;
export const ANCHOR_TIMEOUT_MS = 5000;

// bigint columns arrive as text; BigInt() keeps every digit.
type EntryRow = { seq: string; hash: string; hash_vorgaenger: string; art: LedgerKind; nutzlast_canonical: string };

function query<T extends QueryResultRow>(db: Queryable, text: string, values: unknown[] = []): Promise<QueryResult<T>> {
  // Pool and PoolClient answer the same call, but TypeScript does not call a union of overloaded methods.
  return Reflect.apply(db.query, db, [text, values]) as Promise<QueryResult<T>>;
}

const toEntry = (row: EntryRow): ChainEntry => ({
  seq: BigInt(row.seq),
  hash: row.hash,
  prevHash: row.hash_vorgaenger,
  kind: row.art,
  payloadCanonical: row.nutzlast_canonical,
});

// The ledger is always named with its schema: a temporary table of the same name in the session
// of the application must never stand in for it.
export async function readHead(db: Queryable): Promise<LedgerHead> {
  // The length comes from the counter the trigger keeps (migration 20261210100000_ledger_counter):
  // constant cost, where COUNT(*) grew with every entry. The head row itself is an index lookup.
  // After a deletion the counter is below the number of the last entry, as the count was before.
  const { rows } = await query<{ seq: string | null; hash: string | null; count: string }>(db, `
    SELECT (SELECT row_count FROM public.ledger_counter WHERE id = 1) AS count,
           (SELECT seq FROM public.ledger_entry ORDER BY seq DESC LIMIT 1) AS seq,
           (SELECT hash FROM public.ledger_entry ORDER BY seq DESC LIMIT 1) AS hash`);
  const head = rows[0];
  // The count is exact up to 2^53 rows: beyond that JavaScript rounds it, and it could no longer show a gap.
  if (!head) return { seq: 0n, hash: GENESIS_HASH, count: 0 };
  return head.seq === null
    ? { seq: 0n, hash: GENESIS_HASH, count: Number(head.count) }
    : { seq: BigInt(head.seq), hash: head.hash as string, count: Number(head.count) };
}

export async function verifyLedger(db: Queryable): Promise<ChainCheck> {
  // All rows in one query: the ledger grows with sessions, not with heartbeats. This loads the
  // whole chain; page it before about 100 000 rows.
  const { rows } = await query<EntryRow>(db, `SELECT ${ENTRY_COLUMNS} FROM public.ledger_entry ORDER BY seq`);
  const check = verifyChain(rows.map(toEntry));
  if (!check.ok) return check;
  // The counter the trigger keeps and the rows read here must name the same length. A difference means rows went
  // missing or arrived behind the trigger (a bulk load with the check switched off): the chain is not complete.
  const counted = Number((await query<{ count: string }>(db, 'SELECT row_count AS count FROM public.ledger_counter WHERE id = 1')).rows[0].count);
  if (counted !== rows.length) {
    // The first row on which the two readings part: the end of the shorter one plus one.
    return { ok: false, checked: rows.length, brokenSeq: BigInt(Math.min(counted, rows.length) + 1), reason: 'GAP' };
  }
  return check;
}

// With gapless numbering from 1 the number of rows equals the number of the last entry. Anything
// else means that a row was deleted or added behind the trigger: nothing is appended on such a
// chain, a person has to look at the cause.
export class LedgerDamagedError extends Error {
  constructor(
    readonly headSeq: bigint,
    readonly count: number,
  ) {
    super(`ledger is damaged: ${count} rows, but the last entry has the number ${headSeq}; nothing is appended`);
    this.name = 'LedgerDamagedError';
  }
}

// A new anchor would vouch for a replaced tail: without an anchor nothing is appended to a chain
// that has entries.
export class AnchorMissingError extends Error {
  constructor(readonly headSeq: bigint) {
    super(`the ledger has ${headSeq} entries but there is no anchor; nothing is appended`);
    this.name = 'AnchorMissingError';
  }
}

export class AnchorSourceTimeoutError extends Error {
  constructor() {
    super(`the anchor source did not answer within ${ANCHOR_TIMEOUT_MS} ms; nothing is appended`);
    this.name = 'AnchorSourceTimeoutError';
  }
}

// The chain is behind the newest anchor, or a different entry stands at the anchor's number.
// Nothing is appended in that state; a person has to look at the cause.
export class AnchorViolationError extends Error {
  constructor(
    readonly comparison: Exclude<AnchorComparison, 'ok'>,
    readonly anchorSeq: bigint,
    readonly headSeq: bigint,
  ) {
    super(`ledger does not match the newest anchor (${comparison}): head ${headSeq}, anchor ${anchorSeq}`);
    this.name = 'AnchorViolationError';
  }
}

// With gapless numbering from 1 the number of rows equals the number of the last entry. Anything
// else means that a row was deleted or added behind the trigger. A missing counter row reads as
// zero rows while the chain has entries: that is damage as well, and nothing is appended on it.
export function isDamagedChain(head: LedgerHead): boolean {
  return BigInt(head.count) !== head.seq;
}

const refuseDamagedChain = (head: LedgerHead): void => {
  if (isDamagedChain(head)) throw new LedgerDamagedError(head.seq, head.count);
};

// The source must answer in time, in an append, in a new anchor and in the health check: one that hangs would hold
// the lock and a connection for good, or the request that asks how the console is doing.
export async function newestWithin(anchors: AnchorSource): Promise<Anchor | null> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      anchors.newest(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new AnchorSourceTimeoutError()), ANCHOR_TIMEOUT_MS);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

// A new anchor vouches for the chain as it is now, so it is made only on a chain that is sound
// and still matches the newest anchor. Whoever writes a new anchor first checks the previous one
// this way: a daily anchor must not vouch for a restored chain.
// The check, the head and the writing belong together under the lock, which the command line of
// stage 2B takes around them. This function never writes: writing is the job of the source.
export async function createAnchor(db: Queryable, anchors: AnchorSource): Promise<Anchor> {
  const head = await readHead(db);
  // Within the limit here as well: a source that hangs would stop the command that makes the daily anchor.
  const newest = await newestWithin(anchors);
  if (head.count > 0 && !newest) throw new AnchorMissingError(head.seq);
  if (newest) {
    const comparison = await checkAnchor(db, newest);
    if (comparison !== 'ok') throw new AnchorViolationError(comparison, newest.seq, head.seq);
  }
  refuseDamagedChain(head);
  // Server time of the application, never a time that a device sent.
  return { ...head, createdAt: new Date().toISOString() };
}

export async function checkAnchor(db: Queryable, anchor: Anchor): Promise<AnchorComparison> {
  // Before anything is compared: an anchor read from a corrupt file must not pass silently.
  if (!isAnchor(anchor)) throw new TypeError('invalid anchor');
  return compareAgainstHead(db, anchor, await readHead(db));
}

// The comparison, once the caller has the head: an append reads it under the lock anyway, and a second reading
// per append bought nothing. An anchor on the empty chain is valid whatever the head says (compareAnchor).
export async function compareAgainstHead(db: Queryable, anchor: Anchor, head: LedgerHead): Promise<AnchorComparison> {
  if (!isAnchor(anchor)) throw new TypeError('invalid anchor');
  if (anchor.seq === 0n) return 'ok';
  const { rows } = await query<EntryRow>(db, `SELECT ${ENTRY_COLUMNS} FROM public.ledger_entry WHERE seq = $1`, [anchor.seq.toString()]);
  return compareAnchor(anchor, head, rows.length === 0 ? null : toEntry(rows[0]));
}

export async function appendLedger(pool: Pool, entry: NewLedgerEntry, anchors: AnchorSource): Promise<ChainEntry> {
  // Before the first await: a payload JSON cannot carry is refused here, and every later step works
  // on text that nobody can change in between.
  const payloadCanonical = canonicalJson(entry.payload);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`SET LOCAL lock_timeout = '${LOCK_TIMEOUT_MS}ms'`);
    await client.query(LOCK);
    // Read under the lock, before the head: an anchor published while this call waited for the lock
    // still counts. A source that fails ends in the catch below, like a refused row.
    const newestAnchor = await newestWithin(anchors);
    const head = await readHead(client);
    if (newestAnchor) {
      const comparison = await compareAgainstHead(client, newestAnchor, head);
      if (comparison !== 'ok') throw new AnchorViolationError(comparison, newestAnchor.seq, head.seq);
    } else if (head.count > 0) {
      // A source without anchors is allowed on the empty chain only: an anchor made there stays valid.
      throw new AnchorMissingError(head.seq);
    }
    refuseDamagedChain(head);
    const seq = head.seq + 1n;
    const hash = entryHash(seq, head.hash, entry.kind, payloadCanonical);
    await client.query(
      `INSERT INTO public.ledger_entry (${ENTRY_COLUMNS}) VALUES ($1, $2, $3, $4, $5)`,
      [seq.toString(), hash, head.hash, entry.kind, payloadCanonical],
    );
    await client.query('COMMIT');
    client.release();
    return { seq, hash, prevHash: head.hash, kind: entry.kind, payloadCanonical };
  } catch (error) {
    // Ends the transaction and frees the lock also when the database refused the row.
    let usable = true;
    await client.query('ROLLBACK').catch(() => {
      usable = false;
    });
    // A client whose rollback failed may still sit in a transaction: it is destroyed, not reused.
    client.release(!usable);
    throw error;
  }
}
