import { beginSetup } from '../../../features/auth/setup';
import { handle } from '../../../features/auth/route';

// The options of a registration, for a word that is known, unused and not expired.
export function POST(request: Request) {
  return handle(request, (ctx) => beginSetup(request, ctx));
}
