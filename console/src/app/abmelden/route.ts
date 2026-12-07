import { handle } from '../../features/auth/route';
import { COOKIE, cookieHeader, cookieValue, endSession, signedIn } from '../../features/auth/sessions';

// Signs this session out and clears its cookie; the proxy checked the origin already.
export function POST(request: Request): Promise<Response> {
  return handle(request, async (ctx) => {
    const me = await signedIn(ctx, cookieValue(request.headers.get('cookie'), COOKIE));
    if (me) await endSession(ctx, me.sessionId);
    return new Response(null, { status: 204, headers: { 'set-cookie': cookieHeader(COOKIE, '', 0) } });
  });
}
