import { beginRecovery } from '../../../features/auth/recover';
import { handle } from '../../../features/auth/route';

// The options of a registration, for a recovery code that is known and unused.
export function POST(request: Request) {
  return handle(request, (ctx) => beginRecovery(request, ctx));
}
