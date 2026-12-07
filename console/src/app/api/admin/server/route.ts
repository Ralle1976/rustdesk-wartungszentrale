import { requireSignedIn } from '../../../../features/auth/guard';
import { handle } from '../../../../features/auth/route';
import { readServerOverview } from '../../../../features/admin/serverStatus';

export const dynamic = 'force-dynamic';

export function GET(request: Request): Promise<Response> {
  return handle(request, async (ctx) => {
    await requireSignedIn(ctx);
    const data = await readServerOverview(ctx);
    return Response.json(data, { headers: { 'cache-control': 'no-store' } });
  });
}
