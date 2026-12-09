import { requireSignedIn } from '../../../../features/auth/guard';
import { handle } from '../../../../features/auth/route';
import { listSessions, parseSessionFilter, sessionFilterValues } from '../../../../features/devices/sessions';

export const dynamic = 'force-dynamic';

export function GET(request: Request): Promise<Response> {
  return handle(request, async (ctx) => {
    await requireSignedIn(ctx);
    const params = new URL(request.url).searchParams;
    const values = sessionFilterValues(Object.fromEntries(params));
    const page = Number(params.get('page') ?? 1);
    const data = await listSessions(ctx.pool, parseSessionFilter(values, page));
    return Response.json(data, { headers: { 'cache-control': 'no-store' } });
  });
}
