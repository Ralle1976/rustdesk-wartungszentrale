import { requireSignedIn } from '../../../features/auth/guard';
import { handle } from '../../../features/auth/route';
import { readHealth } from '../../../features/admin/health';

export const dynamic = 'force-dynamic';

export function GET(request: Request): Promise<Response> {
  return handle(request, async (ctx) => {
    await requireSignedIn(ctx);
    const health = await readHealth({ pool: ctx.pool, anchors: ctx.anchors });
    return Response.json(health, { status: health.ok ? 200 : 503, headers: { 'cache-control': 'no-store' } });
  });
}
