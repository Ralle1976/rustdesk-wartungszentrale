import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import type { Context } from './context';
import { mayChange } from './keyrule';
import { CONFIRMATION_REQUIRED, NEEDS_CONFIRMATION, NOT_SIGNED_IN, Refused } from './route';
import { COOKIE, cookieValue, isFresh, signedIn, type SignedIn } from './sessions';

// The session of a request, decided by the server. The proxy never decides who is signed in.
async function fromRequest(ctx: Context): Promise<SignedIn | null> {
  return signedIn(ctx, cookieValue((await headers()).get('cookie'), COOKIE));
}

// For pages: without a valid session the person lands on the sign-in page.
export async function requireSession(ctx: Context): Promise<SignedIn> {
  const me = await fromRequest(ctx);
  if (!me) redirect('/anmeldung');
  return me;
}

// For routes that act on behalf of a person.
export async function requireSignedIn(ctx: Context): Promise<SignedIn> {
  const me = await fromRequest(ctx);
  if (!me) throw new Refused(NOT_SIGNED_IN, 401);
  return me;
}

// For a critical action: the role may change, and a WebAuthn assertion lies within the last five minutes.
export async function requireFresh(ctx: Context): Promise<SignedIn> {
  const me = await requireSignedIn(ctx);
  if (!mayChange(me.role)) throw new Refused('Dafür ist die Rolle Eigentümer oder Admin nötig.', 403);
  if (!isFresh(me.verifiedAt)) throw new Refused(NEEDS_CONFIRMATION, 403, CONFIRMATION_REQUIRED);
  return me;
}
