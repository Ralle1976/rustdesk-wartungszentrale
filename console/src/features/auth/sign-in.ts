import type { AuthenticationResponseJSON } from '@simplewebauthn/server';
import { clientAddress } from '../devices/request';
import type { Context } from './context';
import { envelope, noteException, storedFlags, takeFlow } from './flow';
import { isBoundKey, keyVerdict } from './keyrule';
import { HARDWARE_KEY_NEEDED, SIGN_IN_FAILED, Refused, readJson } from './route';
import { flowCookie, openSession, sessionCookie, type SignedIn } from './sessions';
import { assertionOptions, toCredential, verifyAssertion } from './webauthn';

const NO_SECRET = { invitationId: null, recoveryCodeId: null } as const;

export async function beginSignIn(request: Request, ctx: Context): Promise<Response> {
  await ctx.limits.admitLogin(clientAddress(request));
  // Without keys given, the authenticator shows its own list of passkeys for this console.
  const options = await assertionOptions(ctx.console);
  const flow = ctx.challenges.put({ kind: 'login', personId: null, ...NO_SECRET }, options.challenge);
  return Response.json(options, { headers: { 'set-cookie': flowCookie(flow.id) } });
}

export async function finishSignIn(request: Request, ctx: Context, now = new Date()): Promise<Response> {
  await ctx.limits.admitLogin(clientAddress(request));
  const flow = takeFlow(request, ctx, ['login']);
  const answer = envelope(await readJson(request));
  const key = await ctx.prisma.passkey.findUnique({ where: { credential_id: answer.id }, include: { person: true } });
  // An unknown or withdrawn key, or a switched-off person, gets the same answer as a wrong signature.
  if (!key || key.revoked_at !== null || key.person.state !== 'active') throw new Refused(SIGN_IN_FAILED, 401);
  const assertion = await verifyAssertion(ctx.console, flow.challenge, answer.response as AuthenticationResponseJSON, toCredential(key));
  if (!assertion) throw new Refused(SIGN_IN_FAILED, 401);
  // The rule reads the flags of the registration and those of this assertion.
  const bound = isBoundKey(storedFlags(key)) && isBoundKey(assertion.flags);
  const verdict = keyVerdict(key.person.role, bound, ctx.console.requireHardwareKey);
  if (verdict === 'refused') throw new Refused(HARDWARE_KEY_NEEDED, 403);
  // The entry names the facts the key was registered with, and the assertion has to say the same.
  if (verdict === 'exception') await noteException(ctx, 'login', key.person, storedFlags(key), key.aaguid ?? 'unknown');
  await ctx.prisma.passkey.update({ where: { id: key.id }, data: { counter: BigInt(assertion.newCounter), last_used_at: now } });
  const session = await openSession(ctx, key.person_id, request.headers.get('user-agent'), now);
  return Response.json({ ok: true }, { headers: { 'set-cookie': sessionCookie(session.token) } });
}

// A fresh confirmation for a critical action: an assertion with a key of the signed-in person.
export async function beginConfirmation(ctx: Context, me: SignedIn): Promise<Response> {
  const keys = await ctx.prisma.passkey.findMany({ where: { person_id: me.personId, revoked_at: null }, select: { credential_id: true } });
  if (keys.length === 0) throw new Refused(SIGN_IN_FAILED, 403);
  const options = await assertionOptions(ctx.console, keys.map((key) => key.credential_id));
  const flow = ctx.challenges.put({ kind: 'confirm', personId: me.personId, ...NO_SECRET }, options.challenge);
  return Response.json(options, { headers: { 'set-cookie': flowCookie(flow.id) } });
}

export async function finishConfirmation(request: Request, ctx: Context, me: SignedIn, now = new Date()): Promise<Response> {
  const flow = takeFlow(request, ctx, ['confirm']);
  if (flow.personId !== me.personId) throw new Refused(SIGN_IN_FAILED, 401);
  const answer = envelope(await readJson(request));
  const key = await ctx.prisma.passkey.findFirst({ where: { credential_id: answer.id, person_id: me.personId, revoked_at: null } });
  const assertion = key ? await verifyAssertion(ctx.console, flow.challenge, answer.response as AuthenticationResponseJSON, toCredential(key)) : null;
  if (!key || !assertion) throw new Refused(SIGN_IN_FAILED, 401);
  const bound = isBoundKey(storedFlags(key)) && isBoundKey(assertion.flags);
  const verdict = keyVerdict(me.role, bound, ctx.console.requireHardwareKey);
  if (verdict === 'refused') throw new Refused(HARDWARE_KEY_NEEDED, 403);
  if (verdict === 'exception') await noteException(ctx, 'confirmation', { id: me.personId, name: me.name, role: me.role }, storedFlags(key), key.aaguid ?? 'unknown');
  await ctx.prisma.passkey.update({ where: { id: key.id }, data: { counter: BigInt(assertion.newCounter), last_used_at: now } });
  // From here on the session is confirmed for five minutes.
  await ctx.prisma.console_session.update({ where: { id: me.sessionId }, data: { verified_at: now } });
  return Response.json({ ok: true });
}
