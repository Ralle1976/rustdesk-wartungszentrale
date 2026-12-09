import type { SessionFilterValues, SessionPage } from '../../features/devices/sessions';

// The filter as /api/admin/sessions reads it.
export function toParams(values: SessionFilterValues, page: number): URLSearchParams {
  const params = new URLSearchParams();
  if (values.device.trim()) params.set('device', values.device.trim());
  if (values.zone.trim()) params.set('zone', values.zone.trim());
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
