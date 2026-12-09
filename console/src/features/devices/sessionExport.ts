import type { Context } from '../auth/context';
import { mayExportAudit } from '../auth/keyrule';
import { Refused } from '../auth/route';
import type { SignedIn } from '../auth/sessions';
import { escapeCsvCell } from '../../lib/csv';
import { formatMinute } from '../../lib/pageTime';
import { zoneLabel } from '../../lib/zones';
import { appendLedger } from '../ledger/ledger';
import { actorOf, carrierOf } from '../persons/entry';
import {
  listSessions,
  SESSIONS_MAX_PER_PAGE,
  sessionStateWord,
  type SessionFilter,
  type SessionRow,
  type SessionSummary,
} from './sessions';

// The sessions of a filter as a proof to hand on: the whole filtered list, the newest first, one file,
// and an entry in the ledger that says who read it. The reader of the page hands out one page at a
// time and clamps a page to its own size, so the proof reads it page by page until the cap.

export const SESSIONS_EXPORT_LIMIT = 500;

type ExportFormat = 'csv' | 'json';

// The proof is read in a spreadsheet: a byte order mark so that Excel opens the German words in UTF-8
// without broken letters. The audit CSV stays without it: its reader is a tool, not a person.
const BOM = '\uFEFF';

const CSV_HEADER = 'Sitzung,Gerät,RustDesk-ID,Mandant,Zone,Begonnen,Beendet,Dauer (Sekunden),Zustand';

// The session in the words of the page: readable German where the page reads German, numbers where a
// spreadsheet counts. A time without an instant stays empty.
const toCsvRow = (session: SessionRow): string =>
  [
    String(session.sessionNo),
    session.hostname ?? '',
    session.rustdeskId,
    session.tenantName ?? '',
    zoneLabel(session.zone),
    session.startedAt ? formatMinute(session.startedAt) : '',
    session.endedAt ? formatMinute(session.endedAt) : '',
    session.durationSeconds === null ? '' : String(session.durationSeconds),
    sessionStateWord(session.complete),
  ]
    .map(escapeCsvCell)
    .join(',');

export function formatSessionsCsv(rows: readonly SessionRow[]): string {
  const lines = [CSV_HEADER, ...rows.map(toCsvRow)];
  return `${BOM}${lines.join('\r\n')}\r\n`;
}

export async function exportSessions(
  ctx: Pick<Context, 'pool' | 'anchors'>,
  me: SignedIn,
  filter: SessionFilter,
  format: ExportFormat,
): Promise<{ contentType: string; filename: string; body: string; ledgerSeq: string; exportedCount: number }> {
  if (!mayExportAudit(me.role)) {
    throw new Refused('Sitzungs-Exporte sind nur für Eigentümer, Admins und Auditoren freigegeben.', 403);
  }

  // The reader of the page clamps a page to its own size (sessions.ts); the proof pages through it until
  // its list is whole or the cap ends the reading.
  const rows: SessionRow[] = [];
  let summary: SessionSummary = { total: 0, open: 0, incomplete: 0, durationSeconds: 0 };
  for (let pageNo = 1; ; pageNo += 1) {
    const list = await listSessions(ctx.pool, { ...filter, page: pageNo, limit: SESSIONS_MAX_PER_PAGE });
    rows.push(...list.rows);
    summary = list.summary;
    // The list is whole once a page came back short of a full page or the count is reached; the cap
    // ends the reading before the count does.
    if (list.rows.length < SESSIONS_MAX_PER_PAGE || rows.length >= list.total) break;
    if (rows.length >= SESSIONS_EXPORT_LIMIT) break;
  }
  const sessions = rows.slice(0, SESSIONS_EXPORT_LIMIT);
  const carrier = carrierOf(me);

  // Mandatory immutable ledger entry for every export: the proof names the one who read it.
  const auditEntry = await appendLedger(
    ctx.pool,
    {
      kind: 'ADMIN',
      payload: {
        type: 'session_export',
        format,
        row_count: sessions.length,
        filter: {
          device: filter.rustdeskId?.trim() || null,
          zone: filter.zone ?? null,
          from: filter.from?.toISOString() ?? null,
          to: filter.to?.toISOString() ?? null,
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
      filename: `wartungszentrale-sitzungen-${stamp}.csv`,
      body: formatSessionsCsv(sessions),
      ledgerSeq: auditEntry.seq.toString(),
      exportedCount: sessions.length,
    };
  }

  return {
    contentType: 'application/json; charset=utf-8',
    filename: `wartungszentrale-sitzungen-${stamp}.json`,
    body: JSON.stringify(
      {
        exportedAt: new Date().toISOString(),
        exportedBy: { name: me.name, role: me.role },
        exportEntrySeq: auditEntry.seq.toString(),
        count: sessions.length,
        summary,
        sessions,
      },
      null,
      2,
    ),
    ledgerSeq: auditEntry.seq.toString(),
    exportedCount: sessions.length,
  };
}
