import { requireSignedIn } from '../../../../features/auth/guard';
import { handle } from '../../../../features/auth/route';
import { queryAuditLedger, type AuditFilter } from '../../../../features/audit/service';

export const dynamic = 'force-dynamic';

export function GET(request: Request): Promise<Response> {
  return handle(request, async (ctx) => {
    await requireSignedIn(ctx);
    const params = new URL(request.url).searchParams;
    const rawKind = params.get('kind');
    const filter: AuditFilter = {
      kind: rawKind === 'ADMIN' || rawKind === 'SESSION' ? rawKind : '',
      action: params.get('action') ?? undefined,
      actor: params.get('actor') ?? undefined,
      device: params.get('device') ?? undefined,
      uuid: params.get('uuid') ?? undefined,
      zone: params.get('zone') ?? undefined,
      batch: params.get('batch') ?? undefined,
      from: params.get('from') ?? undefined,
      to: params.get('to') ?? undefined,
      q: params.get('q') ?? undefined,
      limit: Number(params.get('limit') ?? 100),
      offset: Number(params.get('offset') ?? 0),
    };
    const result = await queryAuditLedger(ctx.pool, filter);
    return Response.json(result, { headers: { 'cache-control': 'no-store' } });
  });
}
