import type { Context } from '../auth/context';
import { mayExportAudit } from '../auth/keyrule';
import { Refused } from '../auth/route';
import type { SignedIn } from '../auth/sessions';
import { appendLedger } from '../ledger/ledger';
import { actorOf, carrierOf } from '../persons/entry';
import { queryAuditLedger, type AuditEntryView, type AuditFilter } from './service';

// Neutralizes spreadsheet formula injection (CWE-1236) and escapes RFC 4180 CSV cells.
export function escapeCsvCell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replaceAll('"', '""')}"`;
  }
  return safe;
}

export function formatAuditCsv(entries: readonly AuditEntryView[]): string {
  const header = ['seq', 'created_at', 'kind', 'action', 'actor', 'actor_role', 'device', 'hash', 'prev_hash', 'payload'];
  const lines = [header.join(',')];
  for (const entry of entries) {
    lines.push(
      [
        entry.seq,
        entry.createdAt,
        entry.kind,
        entry.actionType,
        entry.actor ?? '',
        entry.actorRole ?? '',
        entry.deviceRef ?? '',
        entry.hash,
        entry.prevHash,
        entry.payloadCanonical,
      ]
        .map(escapeCsvCell)
        .join(','),
    );
  }
  return `${lines.join('\r\n')}\r\n`;
}

export async function exportAuditLedger(
  ctx: Pick<Context, 'pool' | 'anchors'>,
  me: SignedIn,
  filter: AuditFilter,
  format: 'csv' | 'json',
): Promise<{ contentType: string; filename: string; body: string; ledgerSeq: string; exportedCount: number }> {
  if (!mayExportAudit(me.role)) {
    throw new Refused('Audit-Exporte sind nur für Eigentümer, Admins und Auditoren freigegeben.', 403);
  }

  const queried = await queryAuditLedger(ctx.pool, { ...filter, limit: Math.min(filter.limit ?? 500, 500), offset: 0 });
  const carrier = carrierOf(me);

  // Mandatory immutable audit trail entry for every audit log export.
  const auditEntry = await appendLedger(
    ctx.pool,
    {
      kind: 'ADMIN',
      payload: {
        type: 'audit_export',
        format,
        row_count: queried.entries.length,
        filter: {
          kind: filter.kind || null,
          action: filter.action?.trim() || null,
          actor: filter.actor?.trim() || null,
          device: filter.device?.trim() || null,
          from: filter.from?.trim() || null,
          to: filter.to?.trim() || null,
          q: filter.q?.trim() || null,
        },
        ...actorOf(carrier),
      },
    },
    ctx.anchors,
  );

  const stamp = new Date().toISOString().slice(0, 19).replaceAll(':', '-');
  if (format === 'csv') {
    return {
      contentType: 'text/csv; charset=utf-8',
      filename: `wartungszentrale-audit-${stamp}.csv`,
      body: formatAuditCsv(queried.entries),
      ledgerSeq: auditEntry.seq.toString(),
      exportedCount: queried.entries.length,
    };
  }

  return {
    contentType: 'application/json; charset=utf-8',
    filename: `wartungszentrale-audit-${stamp}.json`,
    body: JSON.stringify(
      {
        exportedAt: new Date().toISOString(),
        exportedBy: { name: me.name, role: me.role },
        exportAuditSeq: auditEntry.seq.toString(),
        headSeq: queried.headSeq,
        headHash: queried.headHash,
        count: queried.entries.length,
        entries: queried.entries,
      },
      null,
      2,
    ),
    ledgerSeq: auditEntry.seq.toString(),
    exportedCount: queried.entries.length,
  };
}
