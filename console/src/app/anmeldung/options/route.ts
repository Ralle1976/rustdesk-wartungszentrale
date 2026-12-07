import { beginSignIn } from '../../../features/auth/sign-in';
import { handle } from '../../../features/auth/route';

// The options of a sign-in: what the browser needs before it asks the authenticator.
export function POST(request: Request) {
  return handle(request, (ctx) => beginSignIn(request, ctx));
}
