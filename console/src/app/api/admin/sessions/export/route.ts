import { requireSignedIn } from '../../../../../features/auth/guard';
import { Refused, handle, readJson } from '../../../../../features/auth/route';
import { parseSessionFilter, type SessionFilterValues } from '../../../../../features/devices/sessions';
import { exportSessions } from '../../../../../features/devices/sessionExport';

export const dynamic = 'force-dynamic';

export function POST(request: Request): Promise<Response> {
  return handle(request, async (ctx) => {
    const me = await requireSignedIn(ctx);
    const body = await readJson(request);
    const format = body.format === 'csv' || body.format === 'json' ? body.format : null;
    if (!format) {
      throw new Refused('Export-Format muss "csv" oder "json" sein.');
    }
    // The filter in the words of the page: what cannot be read narrows the list not, like on the page itself.
    const values: SessionFilterValues = {
      device: typeof body.device === 'string' ? body.device : '',
      zone: typeof body.zone === 'string' ? body.zone : '',
      uuid: typeof body.uuid === 'string' ? body.uuid : '',
      from: typeof body.from === 'string' ? body.from : '',
      to: typeof body.to === 'string' ? body.to : '',
    };
    const exported = await exportSessions(ctx, me, parseSessionFilter(values), format);
    return new Response(exported.body, {
      status: 200,
      headers: {
        'content-type': exported.contentType,
        'content-disposition': `attachment; filename="${exported.filename}"`,
        'x-session-export-seq': exported.ledgerSeq,
        'cache-control': 'no-store',
      },
    });
  });
}
