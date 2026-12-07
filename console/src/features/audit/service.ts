import type { Context } from '../auth/context';
import { checkAnchor, readHead, verifyLedger } from '../ledger/ledger';
import type { ChainCheck, LedgerKind } from '../ledger/chain';
import { periodOf } from './period';

export type AuditFilter = {
  kind?: LedgerKind | '';
  action?: string;
  actor?: string;
  device?: string;
  from?: string;
  to?: string;
  q?: string;
  limit?: number;
  offset?: number;
};

export type AuditEntryView = {
  seq: string;
  hash: string;
  prevHash: string;
  kind: LedgerKind;
  actionType: string;
  actor: string | null;
  actorRole: string | null;
  deviceRef: string | null;
  createdAt: string;
  payload: Record<string, unknown>;
  payloadCanonical: string;
};

export type AuditQueryResult = {
  entries: AuditEntryView[];
  totalMatched: number;
  headSeq: string;
  headHash: string;
  totalEntries: number;
  distinctActions: string[];
};

export type AuditIntegrityReport = {
  chain: {
    ok: boolean;
    checked: number;
    brokenSeq: string | null;
    reason: string | null;
  };
  head: {
    seq: string;
    hash: string;
    count: number;
  };
  anchor: {
    present: boolean;
    seq: string | null;
    createdAt: string | null;
    status: 'ok' | 'missing' | 'behind' | 'diverged' | 'error';
  };
};

type RawLedgerRow = {
  seq: string;
  hash: string;
  hash_vorgaenger: string;
  art: LedgerKind;
  nutzlast_canonical: string;
  erstellt_am: Date;
};

function summarizeRow(row: RawLedgerRow): AuditEntryView {
  let payload: Record<string, unknown> = {};
  try {
    const parsed = JSON.parse(row.nutzlast_canonical) as unknown;
    if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
      payload = parsed as Record<string, unknown>;
    }
  } catch {
    payload = {};
  }

  const actionType = typeof payload.type === 'string' ? payload.type : row.art.toLowerCase();
  const personObj = typeof payload.person === 'object' && payload.person !== null ? (payload.person as Record<string, unknown>) : null;
  const deviceObj = typeof payload.device === 'object' && payload.device !== null ? (payload.device as Record<string, unknown>) : null;
  const reportedObj = typeof payload.reported === 'object' && payload.reported !== null ? (payload.reported as Record<string, unknown>) : null;

  const actor =
    (typeof payload.by === 'string' && payload.by) ||
    (typeof payload.os_user === 'string' && `CLI:${payload.os_user}`) ||
    (typeof personObj?.name === 'string' && personObj.name) ||
    null;

  const actorRole =
    (typeof payload.by_role === 'string' && payload.by_role) ||
    (typeof personObj?.role === 'string' && personObj.role) ||
    null;

  const deviceRef =
    (typeof deviceObj?.rustdesk_id === 'string' && deviceObj.rustdesk_id) ||
    (typeof payload.rustdesk_id === 'string' && payload.rustdesk_id) ||
    (typeof deviceObj?.id === 'string' && deviceObj.id) ||
    // A report of a device names its ID in its own part (features/devices/endpoints.ts).
    (typeof reportedObj?.id === 'string' && reportedObj.id) ||
    null;

  return {
    seq: row.seq,
    hash: row.hash,
    prevHash: row.hash_vorgaenger,
    kind: row.art,
    actionType,
    actor,
    actorRole,
    deviceRef,
    createdAt: row.erstellt_am.toISOString(),
    payload,
    payloadCanonical: row.nutzlast_canonical,
  };
}

function buildWhereClause(filter: AuditFilter): { whereSql: string; values: unknown[] } {
  const clauses: string[] = [];
  const values: unknown[] = [];
  const push = (value: unknown): string => {
    values.push(value);
    return `$${values.length}`;
  };

  if (filter.kind === 'SESSION' || filter.kind === 'ADMIN') {
    clauses.push(`art = ${push(filter.kind)}`);
  }
  if (filter.action && filter.action.trim() !== '') {
    clauses.push(`nutzlast->>'type' = ${push(filter.action.trim())}`);
  }
  if (filter.actor && filter.actor.trim() !== '') {
    const p = push(`%${filter.actor.trim()}%`);
    clauses.push(`(nutzlast->>'by' ILIKE ${p} OR nutzlast->'person'->>'name' ILIKE ${p} OR nutzlast->>'os_user' ILIKE ${p})`);
  }
  if (filter.device && filter.device.trim() !== '') {
    const p = push(`%${filter.device.trim()}%`);
    clauses.push(`(nutzlast->'device'->>'rustdesk_id' ILIKE ${p} OR nutzlast->'device'->>'id' ILIKE ${p} OR nutzlast->>'rustdesk_id' ILIKE ${p} OR nutzlast->'reported'->>'id' ILIKE ${p})`);
  }
  const period = periodOf(filter);
  if (period.from) {
    clauses.push(`erstellt_am >= ${push(period.from.toISOString())}`);
  }
  if (period.before) {
    clauses.push(`erstellt_am < ${push(period.before.toISOString())}`);
  }
  if (period.upTo) {
    clauses.push(`erstellt_am <= ${push(period.upTo.toISOString())}`);
  }
  if (filter.q && filter.q.trim() !== '') {
    const p = push(`%${filter.q.trim()}%`);
    clauses.push(`(nutzlast_canonical ILIKE ${p} OR hash ILIKE ${p})`);
  }

  return {
    whereSql: clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '',
    values,
  };
}

export async function queryAuditLedger(
  pool: Context['pool'],
  filter: AuditFilter = {},
): Promise<AuditQueryResult> {
  const limit = Math.min(Math.max(Number(filter.limit) || 100, 1), 500);
  const offset = Math.max(Number(filter.offset) || 0, 0);
  const { whereSql, values } = buildWhereClause(filter);

  const limitParam = `$${values.length + 1}`;
  const offsetParam = `$${values.length + 2}`;

  const [head, rowsResult, countResult, actionsResult] = await Promise.all([
    readHead(pool),
    pool.query<RawLedgerRow>(
      `SELECT seq, hash, hash_vorgaenger, art, nutzlast_canonical, erstellt_am
       FROM public.ledger_entry
       ${whereSql}
       ORDER BY seq DESC
       LIMIT ${limitParam} OFFSET ${offsetParam}`,
      [...values, limit, offset],
    ),
    pool.query<{ count: string }>(`SELECT COUNT(*) AS count FROM public.ledger_entry ${whereSql}`, values),
    pool.query<{ action_type: string }>(
      `SELECT DISTINCT nutzlast->>'type' AS action_type
       FROM public.ledger_entry
       WHERE nutzlast->>'type' IS NOT NULL
       ORDER BY action_type ASC`,
    ),
  ]);

  return {
    entries: rowsResult.rows.map(summarizeRow),
    totalMatched: Number(countResult.rows[0]?.count ?? 0),
    headSeq: head.seq.toString(),
    headHash: head.hash,
    totalEntries: head.count,
    distinctActions: actionsResult.rows.map((r) => r.action_type),
  };
}

export async function checkAuditIntegrity(
  ctx: Pick<Context, 'pool' | 'anchors'>,
): Promise<AuditIntegrityReport> {
  const [chain, head] = await Promise.all([verifyLedger(ctx.pool), readHead(ctx.pool)]);
  let anchorInfo: AuditIntegrityReport['anchor'] = {
    present: false,
    seq: null,
    createdAt: null,
    status: 'missing',
  };

  try {
    const newest = await ctx.anchors.newest();
    if (newest) {
      const comparison = await checkAnchor(ctx.pool, newest);
      anchorInfo = {
        present: true,
        seq: newest.seq.toString(),
        createdAt: newest.createdAt,
        status: comparison === 'ok' ? 'ok' : comparison === 'behind' ? 'behind' : 'diverged',
      };
    }
  } catch {
    anchorInfo = { present: false, seq: null, createdAt: null, status: 'error' };
  }

  return {
    chain: formatChainCheck(chain),
    head: { seq: head.seq.toString(), hash: head.hash, count: head.count },
    anchor: anchorInfo,
  };
}

function formatChainCheck(check: ChainCheck): AuditIntegrityReport['chain'] {
  if (check.ok) {
    return { ok: true, checked: check.checked, brokenSeq: null, reason: null };
  }
  return {
    ok: false,
    checked: check.checked,
    brokenSeq: check.brokenSeq.toString(),
    reason: check.reason,
  };
}

