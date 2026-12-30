import type { Pool } from 'pg';
import type { AnchorSource } from '../ledger/ledger';
import { readHead } from '../ledger/ledger';

export type HealthStatus = {
  ok: boolean;
  database: { ok: boolean; error?: string };
  ledger: { headSeq: string; headHash: string; totalEntries: number; anchorSeq: string | null; error?: string };
  checkedAt: string;
};

// The health of the console: database reachable, the ledger readable, and whether an anchor exists.
// The anchor is optional — its absence does not make the console unhealthy, it only means the chain is not
// yet anchored (stage 2A: nothing may be appended to a non-empty chain without one).
export async function readHealth(
  ctx: Pick<{ pool: Pool; anchors: AnchorSource }, 'pool' | 'anchors'>,
): Promise<HealthStatus> {
  let databaseOk = false;
  let databaseError: string | undefined;
  try {
    await ctx.pool.query<{ readonly 1: number }>('SELECT 1 AS "1"');
    databaseOk = true;
  } catch (error) {
    databaseError = error instanceof Error ? error.message : 'database unreachable';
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
      const anchor = await ctx.anchors.newest();
      anchorSeq = anchor ? anchor.seq.toString() : null;
    } catch (error) {
      ledgerError = error instanceof Error ? error.message : 'anchor unreadable';
    }
  } catch (error) {
    ledgerError = error instanceof Error ? error.message : 'ledger unreadable';
  }

  const ok = databaseOk && !ledgerError;
  return {
    ok,
    database: databaseOk ? { ok: true } : { ok: false, error: databaseError },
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
