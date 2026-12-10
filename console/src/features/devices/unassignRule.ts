import type { Pool, PoolClient, QueryResult, QueryResultRow } from 'pg';

// The one rule of an unassignment and the one guard against it (wave 7, §4.2/4.3), shared by the web path and
// the command line: no second copy that could drift apart. The rule is pure — it reads only what its argument
// carries — so that the page bundle can load this file for the visibility of the button. The guard is the one
// SQL place: clause for clause the filter of the connection view, and the single place a later replacement by
// the view itself would touch.

// The rule (§4.3): an unassignment is offered for a device that is assigned — a tenant stands in the row — and
// whose state allows it. A waiting device has nothing to take back; a disabled one may be unassigned, and the
// step lifts the lock with it (LR-3: the row becomes pending, not a dead end).
export type UnassignVerdict =
  | { ok: true; tenantId: string }
  | { ok: false; reason: 'state'; state: string };

export function unassignVerdict(device: { state: string; tenant_id: string | null }): UnassignVerdict {
  if (device.state !== 'active' && device.state !== 'disabled') {
    return { ok: false, reason: 'state', state: device.state };
  }
  // The verdict carries the id the row names: the callers use it instead of reading the nullable column
  // again, so this rule is the one place that decides and narrows.
  if (device.tenant_id === null) return { ok: false, reason: 'state', state: device.state };
  return { ok: true, tenantId: device.tenant_id };
}

// The refusal of the rule, in the words of the state (§4.3): the row names no tenant to take back, whether it
// waits or an anomalous row lost its tenant. One sentence for both, so web and command line agree.
export function unassignStateSentence(state: string): string {
  return `Das Gerät ist nicht zugeordnet (Zustand „${state}“). Nur zugeordnete Geräte lassen sich zurücknehmen.`;
}

// The refusal of the guard (§4.2, verbatim): why connection evidence stands in the way of taking the
// assignment back, and what to do instead.
export const UNASSIGN_GUARD_SENTENCE =
  'Dieses Gerät hat Verbindungsnachweise in der Protokollkette. Die Zuordnung lässt sich nicht zurücknehmen, ' +
  'weil die Mandanten-Angabe dieser Nachweise über das Gerät gelesen wird und sonst nachträglich leer wäre. ' +
  'Gerät stattdessen sperren, wenn es nicht mehr genutzt werden soll.';

// The evidence clauses, clause for clause the ones of the connection view (migration 20261125140000_verbindung):
// a connection report of this device — its identity triple as the reports carry it, reported.id, reported.uuid
// and observed.zone, so the guard follows the reports like every reader of the chain (wave 6, E6). The first
// four clauses are exactly the partial index ledger_entry_connection, the view filter adds the next two.
export const CONNECTION_EVIDENCE_CLAUSES = `
    art = 'SESSION'
    AND nutzlast->>'type' = 'connection'
    AND nutzlast->'reported'->>'action' IN ('new', 'close')
    AND nutzlast->'reported'->>'conn_id' IS NOT NULL
    AND nutzlast->'reported'->>'id' = $1
    AND nutzlast->'reported'->>'uuid' = $2
    AND nutzlast->'observed'->>'zone' = $3`;

// Pool and PoolClient answer the same call, but TypeScript does not call a union of overloaded methods.
function query<T extends QueryResultRow>(db: Queryable, text: string, values: unknown[] = []): Promise<QueryResult<T>> {
  return Reflect.apply(db.query, db, [text, values]) as Promise<QueryResult<T>>;
}
type Queryable = Pick<Pool, 'query'> | Pick<PoolClient, 'query'>;

// The guard itself (§4.2): does the chain hold at least one connection report of this device? A refusal here
// happens before the append — the device keeps no entry of the attempt, unlike a refused assignment.
export async function deviceHasConnectionEvidence(
  db: Queryable,
  device: { rustdesk_id: string; device_uuid: string; zone: string },
): Promise<boolean> {
  const { rowCount } = await query(
    db,
    `SELECT 1 FROM public.ledger_entry WHERE ${CONNECTION_EVIDENCE_CLAUSES} LIMIT 1`,
    [device.rustdesk_id, device.device_uuid, device.zone],
  );
  return (rowCount ?? 0) > 0;
}
