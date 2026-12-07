import { finishSetup } from '../../../features/auth/setup';
import { handle } from '../../../features/auth/route';

// Stores the key, uses up the word and opens the session. The owner's setup answers with the recovery codes.
export function POST(request: Request) {
  return handle(request, (ctx) => finishSetup(request, ctx));
}
