import { getSsoPublicStatus } from '../../../../../features/sso/config';

export const dynamic = 'force-dynamic';

// Secret-free SSO availability & provider metadata for /anmeldung and /server.
export function GET(): Response {
  return Response.json(getSsoPublicStatus(), {
    headers: { 'cache-control': 'no-store' },
  });
}
