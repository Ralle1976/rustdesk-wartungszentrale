import { requireSignedIn } from '../../../features/auth/guard';
import { handle, Refused } from '../../../features/auth/route';
import { readHealth } from '../../../features/admin/health';

export const dynamic = 'force-dynamic';

export function GET(request: Request): Promise<Response> {
  return handle(request, async (ctx) => {
    // The session lives in the same database as the ledger. When PostgreSQL is down, the lookup of
    // the session fails before the health check can read anything: the state of the chain must not
    // be hidden behind a generic refusal.
    let sessionFailure: { error: unknown } | null = null;
    try {
      await requireSignedIn(ctx);
    } catch (error) {
      // A refusal of the sign-in is no failure of the database: it stays a 401 and the database is
      // not asked at all.
      if (error instanceof Refused) throw error;
      sessionFailure = { error };
    }
    const health = await readHealth({ pool: ctx.pool, anchors: ctx.anchors });
    // The database decides: with it reachable the original error is the honest answer.
    if (sessionFailure !== null && health.database.ok) throw sessionFailure.error;
    return Response.json(health, { status: health.ok ? 200 : 503, headers: { 'cache-control': 'no-store' } });
  });
}
