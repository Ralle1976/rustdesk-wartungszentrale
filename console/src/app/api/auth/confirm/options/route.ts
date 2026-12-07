import { requireSignedIn } from '../../../../../features/auth/guard';
import { handle } from '../../../../../features/auth/route';
import { beginConfirmation } from '../../../../../features/auth/sign-in';

export const dynamic = 'force-dynamic';

// Starts a 5-minute Passkey step-up confirmation for critical admin actions.
export function POST(request: Request): Promise<Response> {
  return handle(request, async (ctx) => {
    const me = await requireSignedIn(ctx);
    return beginConfirmation(ctx, me);
  });
}
