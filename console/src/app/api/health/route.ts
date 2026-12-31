import { requireSignedIn } from '../../../features/auth/guard';
import { Refused, handle } from '../../../features/auth/route';
import { readHealth } from '../../../features/admin/health';

export const dynamic = 'force-dynamic';

export function GET(request: Request): Promise<Response> {
  return handle(request, async (ctx) => {
    try {
      await requireSignedIn(ctx);
    } catch (error) {
      if (error instanceof Refused) {
        return Response.json(
          error.code === null ? { error: error.message } : { error: error.message, code: error.code },
          { status: error.status, headers: { 'cache-control': 'no-store' } },
        );
      }
      // DB/session-lookup failure before authentication: never call readHealth() and never expose database/ledger internals.
      return Response.json(
        { ok: false, error: 'service_unavailable' },
        { status: 503, headers: { 'cache-control': 'no-store' } },
      );
    }
    const health = await readHealth({ pool: ctx.pool, anchors: ctx.anchors });
    return Response.json(health, { status: health.ok ? 200 : 503, headers: { 'cache-control': 'no-store' } });
  });
}
