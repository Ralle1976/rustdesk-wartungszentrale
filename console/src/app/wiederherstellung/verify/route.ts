import { finishRecovery } from '../../../features/auth/recover';
import { handle } from '../../../features/auth/route';

// Uses up the code, stores the new key and opens the session.
export function POST(request: Request) {
  return handle(request, (ctx) => finishRecovery(request, ctx));
}
