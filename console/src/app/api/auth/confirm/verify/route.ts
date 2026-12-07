import { requireSignedIn } from '../../../../../features/auth/guard';
import { handle } from '../../../../../features/auth/route';
import { finishConfirmation } from '../../../../../features/auth/sign-in';

export const dynamic = 'force-dynamic';

// Finishes Passkey step-up confirmation and refreshes session.verified_at.
export function POST(request: Request): Promise<Response> {
  return handle(request, async (ctx) => {
    const me = await requireSignedIn(ctx);
    return finishConfirmation(request, ctx, me);
  });
}
