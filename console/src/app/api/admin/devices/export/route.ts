import { requireSignedIn } from '../../../../../features/auth/guard';
import { Refused, handle, readJson } from '../../../../../features/auth/route';
import type { DeviceFilter, DeviceStatusFilter, DeviceZoneFilter } from '../../../../../features/devices/deviceList';
import { exportDevices } from '../../../../../features/devices/deviceExport';

export const dynamic = 'force-dynamic';

const ZONES: readonly DeviceZoneFilter[] = ['all', 'kunden', 'intern'];
const STATUSES: readonly DeviceStatusFilter[] = ['all', 'online', 'pending', 'offline', 'disabled'];

export function POST(request: Request): Promise<Response> {
  return handle(request, async (ctx) => {
    const me = await requireSignedIn(ctx);
    const body = await readJson(request);
    const format = body.format === 'csv' || body.format === 'json' ? body.format : null;
    if (!format) {
      throw new Refused('Export-Format muss "csv" oder "json" sein.');
    }
    // The filter in the words of the page: what cannot be read narrows the list not, like on the page itself.
    const zone = ZONES.find((value) => value === body.zone) ?? 'all';
    const status = STATUSES.find((value) => value === body.status) ?? 'all';
    const tenantId = typeof body.tenantId === 'string' && body.tenantId.trim() !== '' ? body.tenantId.trim() : null;
    const groupId = typeof body.groupId === 'string' && body.groupId.trim() !== '' ? body.groupId.trim() : null;
    const filter: DeviceFilter = {
      search: typeof body.search === 'string' ? body.search : '',
      zone,
      status,
      ...(tenantId ? { tenantId } : {}),
      ...(groupId ? { groupId } : {}),
    };
    const exported = await exportDevices(ctx, me, filter, format);
    return new Response(exported.body, {
      status: 200,
      headers: {
        'content-type': exported.contentType,
        'content-disposition': `attachment; filename="${exported.filename}"`,
        'x-device-export-seq': exported.ledgerSeq,
        'cache-control': 'no-store',
      },
    });
  });
}
