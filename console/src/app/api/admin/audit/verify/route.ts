import { requireSignedIn } from '../../../../../features/auth/guard';
import { handle } from '../../../../../features/auth/route';
import { checkAuditIntegrity } from '../../../../../features/audit/service';

export const dynamic = 'force-dynamic';

export function POST(request: Request): Promise<Response> {
  return handle(request, async (ctx) => {
    await requireSignedIn(ctx);
    const report = await checkAuditIntegrity(ctx);
    return Response.json(report, { headers: { 'cache-control': 'no-store' } });
  });
}
