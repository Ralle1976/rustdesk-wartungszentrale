import { handle } from '../../../../../features/auth/route';
import { beginSsoLogin } from '../../../../../features/sso/service';

export const dynamic = 'force-dynamic';

// Starts an OIDC Authorization Code + PKCE (S256) flow and redirects the browser to the configured IdP.
export function GET(request: Request): Promise<Response> {
  return handle(request, (ctx) => beginSsoLogin(request, ctx));
}
