import type { Context } from '../auth/context';
import { mayExportAudit } from '../auth/keyrule';
import { Refused } from '../auth/route';
import type { SignedIn } from '../auth/sessions';
import { escapeCsvCell } from '../../lib/csv';
import { formatMinute } from '../../lib/pageTime';
import { appendLedger } from '../ledger/ledger';
import { actorOf, carrierOf } from '../persons/entry';
import { listAdminDevices, type AdminDeviceRow } from '../admin/devices';
import { deviceZoneLabel, matchesDeviceFilter, statusWord, type DeviceFilter } from './deviceList';

// The device inventory as a file to hand on: the whole filtered list, in the order of the page, and an entry in the
// ledger that says who read it. The page filters the same rows with the same rule (deviceList), so the file carries
// what the list shows.

type ExportFormat = 'csv' | 'json';

// The proof is read in a spreadsheet: a byte order mark so that Excel opens the German words in UTF-8 without broken
// letters, as the sessions export does.
const BOM = '\uFEFF';

const CSV_HEADER =
  'RustDesk-ID,Hostname,Zone,Mandant,Status,Letzter Heartbeat,Erstkontakt,Betriebssystem,RustDesk-Version,Benutzer,CPU,Arbeitsspeicher,Geräte-UUID,Adresse geändert';

// The device in the words of the page: readable German where the page reads German, numbers where a spreadsheet
// counts. A field the client never sent stays empty.
const toCsvRow = (device: AdminDeviceRow): string =>
  [
    device.rustdeskId,
    device.hostname ?? '',
    deviceZoneLabel(device.zone),
    device.tenantName ?? '',
    statusWord(device),
    device.lastSeenAt ? formatMinute(device.lastSeenAt) : '',
    formatMinute(device.firstSeenAt),
    device.os ?? '',
    device.clientVersion ?? '',
    device.username ?? '',
    device.cpu ?? '',
    device.memory ?? '',
    device.deviceUuid,
    device.addressChanged ? 'ja' : '',
  ]
    .map(escapeCsvCell)
    .join(',');

export function formatDevicesCsv(rows: readonly AdminDeviceRow[]): string {
  const lines = [CSV_HEADER, ...rows.map(toCsvRow)];
  return `${BOM}${lines.join('\r\n')}\r\n`;
}

export async function exportDevices(
  ctx: Pick<Context, 'prisma' | 'pool' | 'anchors'>,
  me: SignedIn,
  filter: DeviceFilter,
  format: ExportFormat,
): Promise<{ contentType: string; filename: string; body: string; ledgerSeq: string; exportedCount: number }> {
  if (!mayExportAudit(me.role)) {
    throw new Refused('Geräte-Exporte sind nur für Eigentümer, Admins und Auditoren freigegeben.', 403);
  }

  const data = await listAdminDevices(ctx);
  const devices = data.devices.filter((device) => matchesDeviceFilter(device, filter));
  const carrier = carrierOf(me);

  // Mandatory immutable ledger entry for every export: the proof names the one who read it, and the filter it read.
  // The entry comes first, as every entry of this project does: it records the attempt, the file follows.
  const auditEntry = await appendLedger(
    ctx.pool,
    {
      kind: 'ADMIN',
      payload: {
        type: 'device_export',
        format,
        row_count: devices.length,
        filter: {
          search: filter.search.trim() || null,
          zone: filter.zone,
          status: filter.status,
          ...(filter.tenantId ? { tenantId: filter.tenantId } : {}),
          ...(filter.groupId ? { groupId: filter.groupId } : {}),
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
      filename: `wartungszentrale-geraete-${stamp}.csv`,
      body: formatDevicesCsv(devices),
      ledgerSeq: auditEntry.seq.toString(),
      exportedCount: devices.length,
    };
  }

  return {
    contentType: 'application/json; charset=utf-8',
    filename: `wartungszentrale-geraete-${stamp}.json`,
    body: JSON.stringify(
      {
        exportedAt: new Date().toISOString(),
        exportedBy: { name: me.name, role: me.role },
        exportEntrySeq: auditEntry.seq.toString(),
        count: devices.length,
        filter: {
          search: filter.search.trim(),
          zone: filter.zone,
          status: filter.status,
          ...(filter.tenantId ? { tenantId: filter.tenantId } : {}),
          ...(filter.groupId ? { groupId: filter.groupId } : {}),
        },
        devices,
      },
      null,
      2,
    ),
    ledgerSeq: auditEntry.seq.toString(),
    exportedCount: devices.length,
  };
}
