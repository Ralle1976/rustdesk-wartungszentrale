import type { SessionFilterValues, SessionPage } from '../../features/devices/sessions';
import { downloadResponse } from '../../lib/download';

// The filter as /api/admin/sessions and /api/admin/sessions/export read it.
export function toParams(values: SessionFilterValues, page: number): URLSearchParams {
  const params = new URLSearchParams();
  if (values.device.trim()) params.set('device', values.device.trim());
  if (values.zone.trim()) params.set('zone', values.zone.trim());
  if (values.uuid.trim()) params.set('uuid', values.uuid.trim());
  if (values.from.trim()) params.set('from', values.from.trim());
  if (values.to.trim()) params.set('to', values.to.trim());
  params.set('page', String(page));
  return params;
}

// One page of sessions with the filter applied. The list grows with every session, so it is read a page at a time.
export async function readSessions(values: SessionFilterValues, page: number): Promise<SessionPage> {
  const res = await fetch(`/api/admin/sessions?${toParams(values, page).toString()}`, { cache: 'no-store' });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error || `Abfrage fehlgeschlagen (HTTP ${res.status}).`);
  }
  return (await res.json()) as SessionPage;
}

// The sessions of the applied filter as a proof to hand on. The route logs the reading in the ledger and
// names its entry in a header; the file carries the same filter as the list on screen.
export async function exportSessions(format: 'csv' | 'json', values: SessionFilterValues): Promise<string> {
  const res = await fetch('/api/admin/sessions/export', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      format,
      device: values.device.trim(),
      zone: values.zone.trim(),
      uuid: values.uuid.trim(),
      from: values.from.trim(),
      to: values.to.trim(),
    }),
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error || `Export fehlgeschlagen (HTTP ${res.status}).`);
  }
  const seq = res.headers.get('x-session-export-seq') ?? '?';
  await downloadResponse(res, `wartungszentrale-sitzungen.${format}`);
  return seq;
}
