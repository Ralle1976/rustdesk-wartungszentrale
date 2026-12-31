import { downloadResponse } from '../../lib/download';
import type { DeviceFilter } from '../../features/devices/deviceList';

// The device inventory as a proof to hand on. The route files the reading in the ledger and names its entry in a
// header; the file carries the same filter as the list on screen.
export async function exportDevices(format: 'csv' | 'json', filter: DeviceFilter): Promise<string> {
  const res = await fetch('/api/admin/devices/export', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      format,
      search: filter.search.trim(),
      zone: filter.zone,
      status: filter.status,
      ...(filter.tenantId ? { tenantId: filter.tenantId } : {}),
      ...(filter.groupId ? { groupId: filter.groupId } : {}),
    }),
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error || `Export fehlgeschlagen (HTTP ${res.status}).`);
  }
  const seq = res.headers.get('x-device-export-seq') ?? '?';
  await downloadResponse(res, `wartungszentrale-geraete.${format}`);
  return seq;
}
