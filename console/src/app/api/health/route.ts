import { requireSignedIn } from '../../../features/auth/guard';
import { handle } from '../../../features/auth/route';
import { readHealth } from '../../../features/admin/health';

export const dynamic = 'force-dynamic';

export function GET(request: Request): Promise<Response> {
  return handle(request, async (ctx) => {
    let me: unknown;
    try {
      me = await requireSignedIn(ctx);
    } catch (error) {
      // If requireSignedIn throws (e.g. DB error during session lookup when no valid session),
      // the caller is NOT authenticated — every attacker can send a random 64-hex Cookie!
      // Never call readHealth() and never expose internal database/ledger details.
      return new Response(JSON.stringify({ ok: false, error: 'service_unavailable' }), {
        status: 401,
        headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
      });
    }
    const health = await readHealth({ pool: ctx.pool, anchors: ctx.anchors });
    return Response.json(health, { status: health.ok ? 200 : 503, headers: { 'cache-control': 'no-store' } });
  });
}
