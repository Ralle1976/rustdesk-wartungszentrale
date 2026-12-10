import { randomUUID } from 'node:crypto';
import type { Context } from '../auth/context';
import { Refused } from '../auth/route';
import type { SignedIn } from '../auth/sessions';
import { BATCH_MAX, assignVerdict } from '../devices/assignRule';
import { alarmOf } from '../ledger/alarms';
import { appendLedger } from '../ledger/ledger';
import { actorOf, carrierOf } from '../persons/entry';
import { UUID_RE } from './devices';

// The Sammel-Freigabe (wave 6, §3.1.2/3.1.3): at most 100 devices in one request, one entry per device, one
// result per naming. The request answers 200 once it has begun; every device stands on its own. The cap itself
// lives with the pure rule (assignRule.ts), where the page reads it from as well.

export { BATCH_MAX };

export type BatchStatus =
  | 'assigned' | 'refused' | 'conflict' | 'not_found' | 'invalid'
  | 'ledger_failed' | 'update_failed' | 'not_attempted';
export type BatchReason = { code: string; message: string };
export type BatchResult = {
  status: BatchStatus;
  deviceId?: string;
  rustdeskId?: string;
  ledgerSeq?: string;
  reason?: BatchReason;
};
export type BatchSummary = {
  requested: number;
  unique: number;
  assigned: number;
  refused: number;
  conflict: number;
  ledgerFailed: number;
  updateFailed: number;
  notAttempted: number;
};
export type BatchOutcome = { batchId: string; summary: BatchSummary; results: BatchResult[] };

// The sentences of the seven ground codes (§3.1.3). The first two invite a retry, the middle four are the
// alarms of the chain, the last names the lost confirmation. They never carry device data.
const GROUND_SENTENCES: Record<string, string> = {
  LEDGER_BUSY: 'Die Kette ist kurz belegt. Bitte wiederholen.',
  LEDGER_UNAVAILABLE: 'Die Kette ist derzeit nicht erreichbar. Bitte wiederholen.',
  LEDGER_DAMAGED: 'Die Nachweiskette ist nicht lückenlos. Bitte prüfen Sie das Audit-Log.',
  LEDGER_ANCHOR_MISSING: 'Es gibt keinen Anker für die Kette. Bitte prüfen.',
  LEDGER_ANCHOR_TIMEOUT: 'Die Ankerquelle antwortet nicht. Bitte wiederholen.',
  LEDGER_ANCHOR_VIOLATION: 'Die Kette passt nicht zum Anker. Bitte prüfen.',
  LEDGER_UNCONFIRMED: 'Der Nachweis konnte nicht bestätigt werden. Bitte prüfen Sie das Audit-Log.',
};
export const groundSentence = (code: string): string =>
  GROUND_SENTENCES[code] ?? 'Die Kette ist derzeit nicht erreichbar. Bitte wiederholen.';

// The code of a chain refusal: a busy advisory lock invites a retry, the alarms of the ledger keep their own
// codes, every other database failure is reported as unavailable.
export function groundCodeOf(error: unknown): string {
  if (typeof error === 'object' && error !== null && (error as { code?: unknown }).code === '55P03') return 'LEDGER_BUSY';
  const alarm = alarmOf(error);
  if (alarm !== null) return alarm.code;
  return 'LEDGER_UNAVAILABLE';
}

// The preparation without the database (§3.1.8 unit test): names without UUID form stay invalid at their place,
// valid names are lowercased and stand once, at their first naming; repetitions fall away. The slots keep the
// order of the request, so the results can follow it.
export type BatchSlot = { kind: 'invalid'; value: unknown } | { kind: 'device'; id: string };
export function prepareBatchIds(deviceIds: readonly unknown[]): { size: number; slots: BatchSlot[] } {
  const seen = new Set<string>();
  const slots: BatchSlot[] = [];
  deviceIds.forEach((value) => {
    const id = typeof value === 'string' && UUID_RE.test(value) ? value.toLowerCase() : null;
    if (id === null) slots.push({ kind: 'invalid', value });
    else if (!seen.has(id)) { seen.add(id); slots.push({ kind: 'device', id }); }
  });
  return { size: slots.length, slots };
}

// The numbers of the answer (§3.1.2): refused counts the devices the rule turned away before the chain, the
// other columns count their own status, and assigned + conflict + updateFailed are the devices this batch
// carries entries for.
export function summarizeBatch(requested: number, results: BatchResult[]): BatchSummary {
  const count = (status: BatchStatus) => results.filter((r) => r.status === status).length;
  return {
    requested,
    unique: results.length,
    assigned: count('assigned'),
    refused: count('refused') + count('not_found') + count('invalid'),
    conflict: count('conflict'),
    ledgerFailed: count('ledger_failed'),
    updateFailed: count('update_failed'),
    notAttempted: count('not_attempted'),
  };
}

const stopLine = (batchId: string, code: string): string =>
  `assign_batch ${batchId}: stopped with ${code}`; // code and batch id, never device data

// The Nachlese-Regel (§3.1.3): the chain refused the entry, so the chain is searched ONCE for the entry of this
// batch and this position. It stands there → the row was never moved, the attempt is update_failed. It does
// not, or even the search fails → the outcome is unknown, the attempt is ledger_failed. Either way the batch
// stops: nothing after an unclear device may be tried.
export async function handleChainRefusal(
  pool: Context['pool'],
  batchId: string,
  device: { id: string; rustdesk_id: string },
  index: number,
  error: unknown,
  results: BatchResult[],
  stop: (code: string) => void,
): Promise<void> {
  let found: string | null = null;
  let readable = true;
  try {
    const row = await pool.query<{ seq: string }>(
      `SELECT seq FROM public.ledger_entry WHERE nutzlast->'batch'->>'id' = $1 AND nutzlast->'batch'->>'index' = $2`,
      [batchId, index],
    );
    found = row.rows[0] ? row.rows[0].seq.toString() : null;
  } catch {
    readable = false;
  }
  const unconfirmed = { code: 'LEDGER_UNCONFIRMED', message: GROUND_SENTENCES.LEDGER_UNCONFIRMED };
  if (found !== null) {
    results.push({ status: 'update_failed', deviceId: device.id, rustdeskId: device.rustdesk_id, ledgerSeq: found, reason: unconfirmed });
  } else {
    const code = readable ? groundCodeOf(error) : 'LEDGER_UNCONFIRMED';
    results.push({
      status: 'ledger_failed',
      deviceId: device.id,
      rustdeskId: device.rustdesk_id,
      reason: { code, message: groundSentence(code) },
    });
  }
  stop(found !== null || !readable ? 'LEDGER_UNCONFIRMED' : groundCodeOf(error));
}

export async function assignDeviceBatch(
  ctx: Pick<Context, 'prisma' | 'pool' | 'anchors'>,
  me: SignedIn,
  args: { tenantId: string; deviceIds: unknown[] },
): Promise<BatchOutcome> {
  if (!UUID_RE.test(args.tenantId)) throw new Refused('Die Mandanten-Kennung hat nicht die UUID-Form.');
  const tenant = await ctx.prisma.tenant.findUnique({ where: { id: args.tenantId } });
  if (!tenant) throw new Refused('Dieser Mandant wurde nicht gefunden.', 404);

  const batchId = randomUUID();
  const { size, slots } = prepareBatchIds(args.deviceIds);
  const carrier = carrierOf(me);
  const results: BatchResult[] = [];
  let abortCode: string | null = null;
  const stop = (code: string): void => {
    if (abortCode === null) {
      abortCode = code;
      console.error(stopLine(batchId, code));
    }
  };

  for (const slot of slots) {
    if (abortCode !== null) {
      results.push({
        status: 'not_attempted',
        reason: { code: abortCode, message: abortCode === 'database' ? 'Das Gerät konnte nicht gelesen werden. Die Verarbeitung wurde gestoppt.' : groundSentence(abortCode) },
      });
      continue;
    }
    if (slot.kind === 'invalid') {
      results.push({ status: 'invalid', reason: { code: 'invalid', message: 'Die Kennung hat nicht die Form einer Geräte-ID.' } });
      continue;
    }
    const index = results.length + 1; // the 1-based place of this result in the answer (§3.1.4 batch.index)
    try {
      const device = await ctx.prisma.device.findUnique({ where: { id: slot.id } });
      if (!device) {
        results.push({ status: 'not_found', reason: { code: 'not_found', message: 'Das Gerät wurde nicht gefunden.' } });
        continue;
      }
      const verdict = assignVerdict(device, tenant);
      if (!verdict.ok) {
        results.push({
          status: 'refused',
          deviceId: device.id,
          rustdeskId: device.rustdesk_id,
          reason: verdict.reason === 'state'
            ? { code: 'state', message: `Das Gerät ist nicht wartend (Zustand „${device.state}“). Nur wartende Geräte lassen sich zuordnen.` }
            : { code: 'zone', message: `Der Mandant gehört nicht zur Zone „${device.zone}“. Bitte nur Geräte derselben Zone auswählen.` },
        });
        continue;
      }
      const payload = {
        type: 'device_assign',
        device: { id: device.id, rustdesk_id: device.rustdesk_id, device_uuid: device.device_uuid, zone: device.zone },
        tenant: { id: tenant.id, name: tenant.name, kind: tenant.kind },
        previous_state: device.state,
        previous_tenant_id: device.tenant_id,
        batch: { id: batchId, index, size },
        ...actorOf(carrier),
      };
      let seq: string;
      try {
        const entry = await appendLedger(ctx.pool, { kind: 'ADMIN', payload }, ctx.anchors);
        seq = entry.seq.toString();
      } catch (error) {
        await handleChainRefusal(ctx.pool, batchId, device, index, error, results, stop);
        continue;
      }
      try {
        // The row moves only while it still shows the state this request saw (§3.1.3 step 7).
        const changed = await ctx.prisma.device.updateMany({
          where: { id: device.id, state: device.state },
          data: { tenant_id: tenant.id, state: 'active' },
        });
        if (changed.count === 1) {
          results.push({ status: 'assigned', deviceId: device.id, rustdeskId: device.rustdesk_id, ledgerSeq: seq });
        } else {
          results.push({
            status: 'conflict',
            deviceId: device.id,
            rustdeskId: device.rustdesk_id,
            ledgerSeq: seq,
            reason: { code: 'conflict', message: `Das Gerät wurde inzwischen anderweitig verändert. Ihr Versuch steht als Eintrag #${seq}.` },
          });
        }
      } catch {
        // The outcome of the write is unknown: read the row once and say what it shows now.
        try {
          const reread = await ctx.prisma.device.findUnique({ where: { id: device.id } });
          if (reread && reread.state === 'active' && reread.tenant_id === tenant.id) {
            results.push({ status: 'assigned', deviceId: device.id, rustdeskId: device.rustdesk_id, ledgerSeq: seq });
          } else {
            results.push({
              status: 'update_failed',
              deviceId: device.id,
              rustdeskId: device.rustdesk_id,
              ledgerSeq: seq,
              reason: { code: 'UPDATE_FAILED', message: 'Die Änderung des Geräts wurde nicht bestätigt. Der Versuch steht in der Kette.' },
            });
          }
        } catch {
          results.push({
            status: 'update_failed',
            deviceId: device.id,
            rustdeskId: device.rustdesk_id,
            ledgerSeq: seq,
            reason: { code: 'UPDATE_UNCONFIRMED', message: 'Der Ausgang der Änderung ist unbekannt. Die Verarbeitung wurde gestoppt.' },
          });
          stop('UPDATE_UNCONFIRMED');
        }
      }
    } catch {
      // The read of the device failed: this device stays untouched and everything after it is not tried.
      results.push({
        status: 'not_attempted',
        reason: { code: 'database', message: 'Das Gerät konnte nicht gelesen werden. Die Verarbeitung wurde gestoppt.' },
      });
      stop('database');
    }
  }
  return { batchId, summary: summarizeBatch(args.deviceIds.length, results), results };
}
