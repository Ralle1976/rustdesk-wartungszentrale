import type { Context } from '../auth/context';
import { checkAnchor, readHead, verifyLedger } from '../ledger/ledger';
import type { ChainCheck, LedgerKind } from '../ledger/chain';
import { assignEffect, unassignEffect } from '../devices/assignEffect';
import { periodOf } from './period';

export type AuditFilter = {
  kind?: LedgerKind | '';
  action?: string;
  actor?: string;
  device?: string;
  uuid?: string;
  zone?: string;
  batch?: string;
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
  // The two lines of wave 6 on an assignment (§3.1.4): the batch line stands from the payload alone, the
  // effect line needs the row of the device and the count of the attempts at reading time.
  assignBatchLine?: string | null;
  assignEffectLine?: string | null;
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

export type RawLedgerRow = {
  seq: string;
  hash: string;
  hash_vorgaenger: string;
  art: LedgerKind;
  nutzlast_canonical: string;
  erstellt_am: Date;
};

export function summarizeRow(row: RawLedgerRow): AuditEntryView {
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

  const batchObj = typeof payload.batch === 'object' && payload.batch !== null ? (payload.batch as Record<string, unknown>) : null;
  const assignBatchLine =
    typeof batchObj?.index === 'number' && typeof batchObj?.size === 'number'
      ? `Teil einer Sammelzuordnung (Position ${batchObj.index} von ${batchObj.size})`
      : null;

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
    assignBatchLine,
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
  if (filter.device && filter.device.trim() !== '' && filter.uuid && filter.uuid.trim() !== '' && filter.zone && filter.zone.trim() !== '') {
    // The exact device of wave 6 (§3.2.3): all three identifiers of the identity triple are named, so the filter
    // follows the reports and their zone exactly, whether an entry carries the triple of the report or the
    // device part of an admin entry.
    const d = push(filter.device.trim());
    const u = push(filter.uuid.trim());
    const z = push(filter.zone.trim());
    clauses.push(
      `((nutzlast->'reported'->>'id' = ${d} AND nutzlast->'reported'->>'uuid' = ${u} AND nutzlast->'observed'->>'zone' = ${z})` +
      ` OR (nutzlast->'device'->>'rustdesk_id' = ${d} AND nutzlast->'device'->>'device_uuid' = ${u} AND nutzlast->'device'->>'zone' = ${z}))`,
    );
  } else if (filter.device && filter.device.trim() !== '') {
    const p = push(`%${filter.device.trim()}%`);
    clauses.push(`(nutzlast->'device'->>'rustdesk_id' ILIKE ${p} OR nutzlast->'device'->>'id' ILIKE ${p} OR nutzlast->>'rustdesk_id' ILIKE ${p} OR nutzlast->'reported'->>'id' ILIKE ${p})`);
  }
  if (filter.batch && filter.batch.trim() !== '') {
    clauses.push(`nutzlast->'batch'->>'id' = ${push(filter.batch.trim())}`);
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
    // Without a filter the counter the trigger keeps is the total (E1, option 1): no COUNT(*) over the whole chain
    // for the standard page. A filtered page still counts its matches — that number nobody can keep ready.
    whereSql === ''
      ? null
      : pool.query<{ count: string }>(`SELECT COUNT(*) AS count FROM public.ledger_entry ${whereSql}`, values),
    // The action types stand in their own table, which the trigger keeps (migration 20261210100000_ledger_counter):
    // a list of a handful of words no longer costs a DISTINCT over every entry of the chain.
    pool.query<{ action_type: string }>(`SELECT type AS action_type FROM public.ledger_action_type ORDER BY type ASC`),
  ]);

  const entries = rowsResult.rows.map(summarizeRow);
  await attachAssignEffects(pool, entries);

  return {
    entries,
    totalMatched: countResult ? Number(countResult.rows[0]?.count ?? 0) : head.count,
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

// The effectiveness of an assignment or unassignment on the page (wave 6 §3.1.4, wave 7 §4.6): one reading for
// the whole page — the rows of the devices once, the counts of the attempts once over the whole chain (no LIMIT,
// no OFFSET). The list, the export and the detail page read the same lines from the same reader, so nothing can
// drift apart. The unassignment is read by its own branch of the same reader: its expectation is the mirror of
// the assignment's (§4.6), and it needs no attempts — a device carries at most one unassignment per assignment.
export async function attachAssignEffects(pool: Context['pool'], entries: AuditEntryView[]): Promise<void> {
  const objAt = (value: unknown): Record<string, unknown> | null =>
    value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  const wanted = entries
    .filter((e) => e.kind === 'ADMIN' && (e.actionType === 'device_assign' || e.actionType === 'device_unassign'))
    .flatMap((e) => {
      const device = objAt(e.payload.device);
      const tenant = objAt(e.payload.tenant);
      if (!device || !tenant || typeof device.id !== 'string' || typeof tenant.id !== 'string') return [];
      return [{ seq: e.seq, deviceId: device.id, tenantId: tenant.id, type: e.actionType }];
    });
  if (wanted.length === 0) return;

  const deviceIds = [...new Set(wanted.map((w) => w.deviceId))];
  // The attempts count the assignments of a pair (§3.1.4); the unassignment needs no attempts, so its devices
  // stay out of this query — the search itself keeps to device_assign, exactly as before (wave 6).
  const tenantIds = [...new Set(wanted.filter((w) => w.type === 'device_assign').map((w) => w.tenantId))];
  const [deviceRows, attemptRows] = await Promise.all([
    pool.query<{ id: string; state: string; tenant_id: string | null }>(`
      SELECT id, state, tenant_id FROM public.device WHERE id = ANY($1::uuid[])`, [deviceIds]),
    pool.query<{ device_id: string; tenant_id: string; attempts: string }>(`
      SELECT (nutzlast->'device'->>'id') AS device_id,
             (nutzlast->'tenant'->>'id') AS tenant_id,
             count(*)::text AS attempts
      FROM public.ledger_entry
      WHERE art = 'ADMIN'
        AND nutzlast->>'type' = 'device_assign'
        AND nutzlast->'device'->>'id' = ANY($1::text[])
        AND nutzlast->'tenant'->>'id' = ANY($2::text[])
      GROUP BY 1, 2`, [deviceIds, tenantIds]),
  ]);

  const wantedOf = new Map(wanted.map((w) => [w.seq, w]));
  const deviceOf = new Map(deviceRows.rows.map((r) => [r.id, r]));
  const attemptsOf = new Map(attemptRows.rows.map((r) => [`${r.device_id}|${r.tenant_id}`, Number(r.attempts)]));
  for (const e of entries) {
    const w = wantedOf.get(e.seq);
    if (!w) continue;
    const device = deviceOf.get(w.deviceId);
    if (!device) continue;
    e.assignEffectLine = w.type === 'device_unassign'
      ? unassignEffect(device)
      : assignEffect(
          { device: { id: w.deviceId }, tenant: { id: w.tenantId } },
          { state: device.state, tenant_id: device.tenant_id },
          attemptsOf.get(`${w.deviceId}|${w.tenantId}`) ?? 1,
        );
  }
}
