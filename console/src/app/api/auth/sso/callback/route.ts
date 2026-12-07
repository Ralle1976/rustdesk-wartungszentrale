import { handle } from '../../../../../features/auth/route';
import { finishSsoCallback } from '../../../../../features/sso/service';

export const dynamic = 'force-dynamic';

// Verifies OIDC state, PKCE code exchange, JWKS ID-token signature, nonce replay and domain group mapping.
export function GET(request: Request): Promise<Response> {
  return handle(request, (ctx) => finishSsoCallback(request, ctx));
}
