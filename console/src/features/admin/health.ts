import type { Pool } from 'pg';
import type { AnchorSource } from '../ledger/ledger';
import { newestWithin, readHead } from '../ledger/ledger';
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

// The health of the console: database reachable, the ledger readable, and whether an anchor exists.
// The anchor is optional — its absence does not make the console unhealthy, it only means the chain is not
// yet anchored (stage 2A: nothing may be appended to a non-empty chain without one).
export async function readHealth(
  ctx: Pick<{ pool: Pool; anchors: AnchorSource }, 'pool' | 'anchors'>,
): Promise<HealthStatus> {
  try {
    await ctx.pool.query<{ readonly 1: number }>('SELECT 1 AS "1"');
  } catch (error) {
    report(error, 'database unreachable');
    // The ledger is in the database: reading it would only wait for the same timeout a second time.
    return {
      ok: false,
      database: { ok: false, error: 'database unreachable' },
      ledger: { headSeq: '0', headHash: '', totalEntries: 0, anchorSeq: null, error: 'ledger unreadable' },
      checkedAt: new Date().toISOString(),
    };
  }

  let headSeq = '0';
  let headHash = '';
  let totalEntries = 0;
  let anchorSeq: string | null = null;
  let ledgerError: string | undefined;
  try {
    const head = await readHead(ctx.pool);
    headSeq = head.seq.toString();
    headHash = head.hash;
    totalEntries = head.count;
    try {
      const anchor = await newestWithin(ctx.anchors);
      anchorSeq = anchor ? anchor.seq.toString() : null;
    } catch (error) {
      ledgerError = 'anchor unreadable';
      report(error, ledgerError);
    }
  } catch (error) {
    ledgerError = 'ledger unreadable';
    report(error, ledgerError);
  }

  return {
    ok: ledgerError === undefined,
    database: { ok: true },
    ledger: {
      headSeq,
      headHash,
      totalEntries,
      anchorSeq,
      ...(ledgerError ? { error: ledgerError } : {}),
    },
    checkedAt: new Date().toISOString(),
  };
}
