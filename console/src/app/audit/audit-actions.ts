import type { AuditIntegrityReport, AuditQueryResult } from '../../features/audit/service';
import type { AuditFilterValues } from './auditLabels';

// The list grows with every change: it is read a page at a time (limit and offset of /api/admin/audit).
export const PAGE_SIZE = 25;

// The filter of the address bar: a link from a device or a session brings its ID with it. A name that stands for
// several values takes the first.
export function auditFilterValues(params: Record<string, string | string[] | undefined>): AuditFilterValues {
  const one = (name: keyof AuditFilterValues): string => {
    const value = params[name];
    return (Array.isArray(value) ? value[0] : value ?? '').trim();
  };
  return {
    kind: one('kind'),
    action: one('action'),
    actor: one('actor'),
    device: one('device'),
    from: one('from'),
    to: one('to'),
    q: one('q'),
  };
}

// The filter as /api/admin/audit and /api/admin/audit/export read it.
export function toParams(filter: AuditFilterValues): URLSearchParams {
  const params = new URLSearchParams();
  if (filter.kind) params.set('kind', filter.kind);
  if (filter.action) params.set('action', filter.action);
  if (filter.actor.trim()) params.set('actor', filter.actor.trim());
  if (filter.device.trim()) params.set('device', filter.device.trim());
  if (filter.from.trim()) params.set('from', filter.from.trim());
  if (filter.to.trim()) params.set('to', filter.to.trim());
  if (filter.q.trim()) params.set('q', filter.q.trim());
  return params;
}

export function readAuditPage(page: number, filter: AuditFilterValues): Promise<AuditQueryResult> {
  const params = toParams(filter);
  params.set('limit', String(PAGE_SIZE));
  params.set('offset', String(page * PAGE_SIZE));
  return fetchJson(`/api/admin/audit?${params.toString()}`, 'Abfrage fehlgeschlagen');
}

export function verifyAudit(): Promise<AuditIntegrityReport> {
  return fetchJson('/api/admin/audit/verify', 'Integritätsprüfung fehlgeschlagen', { method: 'POST' });
}

// Exports the entries of a filter and makes the browser save the file. Returns the number of the entry that the
// export leaves in the list.
export async function exportAudit(format: 'csv' | 'json', filter: AuditFilterValues): Promise<string> {
  const res = await fetch('/api/admin/audit/export', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ format, ...Object.fromEntries(toParams(filter)), limit: 500 }),
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error || `Export fehlgeschlagen (HTTP ${res.status}).`);
  }
  const seq = res.headers.get('x-audit-export-seq') ?? '?';
  const fileMatch = /filename="([^"]+)"/.exec(res.headers.get('content-disposition') ?? '');
  const blob = await res.blob();
  const downloadUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = downloadUrl;
  link.download = fileMatch?.[1] ?? `wartungszentrale-audit.${format}`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(downloadUrl);
  return seq;
}

// What the check went over: how many entries, up to which number. A line that only assures proves nothing to
// whoever reads it; this one names its ground.
function checkedEntries(report: AuditIntegrityReport): string {
  const count = report.chain.checked;
  if (count === 0) return 'Die Kette ist leer (0 Einträge)';
  return `${count === 1 ? '1 Eintrag' : `${count} Einträge`} bis #${report.head.seq}`;
}

// The line under the actions after a check. The chain and the external anchor are said to agree only when they do:
// an anchor that is missing or differs is a state of its own. A broken chain has its own red line.
const AFTER_CHECK: Record<AuditIntegrityReport['anchor']['status'], string> = {
  ok: ', Kette und Anker stimmen überein.',
  missing: ', die Kette ist intakt. Einen externen Anker gibt es noch nicht.',
  error: ', die Kette ist intakt. Den externen Anker konnte die Prüfung nicht lesen.',
  behind: ', die Kette ist intakt. Der externe Anker stimmt aber nicht mit ihr überein.',
  diverged: ', die Kette ist intakt. Der externe Anker stimmt aber nicht mit ihr überein.',
};

export function describeVerifyResult(report: AuditIntegrityReport): string | null {
  if (!report.chain.ok) return null;
  // An anchor on number 0 beside entries secures none of them: the line says that, not that the two agree.
  if (report.anchor.status === 'ok' && report.anchor.seq === '0' && report.head.seq !== '0') {
    return `${checkedEntries(report)}, die Kette ist intakt. Ein Anker, der Einträge sichert, fehlt noch.`;
  }
  return `${checkedEntries(report)}${AFTER_CHECK[report.anchor.status]}`;
}

async function fetchJson<T>(url: string, failed: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(url, { ...init, cache: 'no-store' });
  if (!res.ok) throw new Error(`${failed} (HTTP ${res.status}).`);
  return (await res.json()) as T;
}
