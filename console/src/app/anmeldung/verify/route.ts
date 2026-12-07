import { finishSignIn } from '../../../features/auth/sign-in';
import { handle } from '../../../features/auth/route';

// The answer of the authenticator. On success the response sets the cookie of the session.
export function POST(request: Request) {
  return handle(request, (ctx) => finishSignIn(request, ctx));
}
