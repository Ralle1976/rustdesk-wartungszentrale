import type { Pool } from 'pg';
import type { Anchor, AnchorComparison } from '../ledger/anchor';
import type { AnchorSource, LedgerHead } from '../ledger/ledger';
import {
  AnchorMissingError,
  AnchorViolationError,
  LedgerDamagedError,
  compareAgainstHead,
  isDamagedChain,
  newestWithin,
  readHead,
} from '../ledger/ledger';
import { describeFailure } from '../../lib/failure';

export type HealthStatus = {
  ok: boolean;
  database: { ok: boolean; error?: string };
  ledger: { headSeq: string; headHash: string; totalEntries: number; anchorSeq: string | null; error?: string };
  checkedAt: string;
};

// A failed step reaches the answer in fixed words only: the message of a database error names host, port and socket,
// and the answer reaches every signed-in person. The log of the server gets the cause as name and code.
const report = (error: unknown, step: string): void =>
  console.error(`console health check failed, ${step}: ${describeFailure(error)}`);

// The state of the chain against the newest anchor. Three states make every write fail: a damaged chain, a chain
// with entries but no anchor, a chain that does not match its anchor. Each of them is found with a constant number
// of lookups — the head, the newest anchor and the entry at its number. The chain is never read through.
const faultOf = async (
  ctx: Pick<{ pool: Pool; anchors: AnchorSource }, 'pool' | 'anchors'>,
  head: LedgerHead,
  newest: Anchor | null,
): Promise<string | undefined> => {
  if (isDamagedChain(head)) {
    report(new LedgerDamagedError(head.seq, head.count), 'ledger damaged');
    return 'ledger damaged';
  }
  if (!newest) {
    // Entries without an anchor: an append would be refused for the same reason.
    if (head.count > 0) {
      report(new AnchorMissingError(head.seq), 'anchor missing');
      return 'anchor missing';
    }
    return undefined;
  }
  let comparison: AnchorComparison;
  try {
    comparison = await compareAgainstHead(ctx.pool, newest, head);
  } catch (error) {
    report(error, 'anchor unreadable');
    return 'anchor unreadable';
  }
  if (comparison === 'ok') return undefined;
  // Behind the anchor (a restored database) or a changed entry at its number: the chain is not the vouched one.
  report(new AnchorViolationError(comparison, newest.seq, head.seq), 'anchor mismatch');
  return 'anchor mismatch';
};

// The health of the console: the database reachable, the ledger readable, and the chain in a state in which the
// writes still work. The anchor is optional on the empty chain — its absence only means that the chain is not yet
// anchored (stage 2A: nothing may be appended to a chain with entries and without an anchor).
export async function readHealth(
  ctx: Pick<{ pool: Pool; anchors: AnchorSource }, 'pool' | 'anchors'>,
): Promise<HealthStatus> {
  const checkedAt = new Date().toISOString();
  const empty: HealthStatus['ledger'] = { headSeq: '0', headHash: '', totalEntries: 0, anchorSeq: null };

  try {
    await ctx.pool.query<{ readonly 1: number }>('SELECT 1 AS "1"');
  } catch (error) {
    report(error, 'database unreachable');
    // The ledger is in the database: reading it would only wait for the same timeout a second time.
    return {
      ok: false,
      database: { ok: false, error: 'database unreachable' },
      ledger: { ...empty, error: 'ledger unreadable' },
      checkedAt,
    };
  }

  let head: LedgerHead;
  try {
    head = await readHead(ctx.pool);
  } catch (error) {
    report(error, 'ledger unreadable');
    return { ok: false, database: { ok: true }, ledger: { ...empty, error: 'ledger unreadable' }, checkedAt };
  }

  let ledger: HealthStatus['ledger'] = {
    headSeq: head.seq.toString(),
    headHash: head.hash,
    totalEntries: head.count,
    anchorSeq: null,
  };

  let newest: Anchor | null;
  try {
    newest = await newestWithin(ctx.anchors);
  } catch (error) {
    report(error, 'anchor unreadable');
    return { ok: false, database: { ok: true }, ledger: { ...ledger, error: 'anchor unreadable' }, checkedAt };
  }
  ledger = { ...ledger, anchorSeq: newest ? newest.seq.toString() : null };

  const fault = await faultOf(ctx, head, newest);
  return {
    ok: fault === undefined,
    database: { ok: true },
    ledger: fault === undefined ? ledger : { ...ledger, error: fault },
    checkedAt,
  };
}
