import { requireSignedIn } from '../../../../../features/auth/guard';
import { Refused, handle, readJson } from '../../../../../features/auth/route';
import type { AuditFilter } from '../../../../../features/audit/service';
import { exportAuditLedger } from '../../../../../features/audit/export';

export const dynamic = 'force-dynamic';

export function POST(request: Request): Promise<Response> {
  return handle(request, async (ctx) => {
    const me = await requireSignedIn(ctx);
    const body = await readJson(request);
    const format = body.format === 'csv' || body.format === 'json' ? body.format : null;
    if (!format) {
      throw new Refused('Export-Format muss "csv" oder "json" sein.');
    }
    const rawKind = body.kind;
    const filter: AuditFilter = {
      kind: rawKind === 'ADMIN' || rawKind === 'SESSION' ? rawKind : '',
      action: typeof body.action === 'string' ? body.action : undefined,
      actor: typeof body.actor === 'string' ? body.actor : undefined,
      device: typeof body.device === 'string' ? body.device : undefined,
      uuid: typeof body.uuid === 'string' ? body.uuid : undefined,
      zone: typeof body.zone === 'string' ? body.zone : undefined,
      batch: typeof body.batch === 'string' ? body.batch : undefined,
      from: typeof body.from === 'string' ? body.from : undefined,
      to: typeof body.to === 'string' ? body.to : undefined,
      q: typeof body.q === 'string' ? body.q : undefined,
      limit: typeof body.limit === 'number' ? body.limit : 500,
    };

    const exported = await exportAuditLedger(ctx, me, filter, format);
    return new Response(exported.body, {
      status: 200,
      headers: {
        'content-type': exported.contentType,
        'content-disposition': `attachment; filename="${exported.filename}"`,
        'x-audit-export-seq': exported.ledgerSeq,
        'cache-control': 'no-store',
      },
    });
  });
}
