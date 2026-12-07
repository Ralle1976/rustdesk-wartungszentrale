import type { RegistrationResponseJSON } from '@simplewebauthn/server';
import { clientAddress } from '../devices/request';
import { toRecord, type PersonRecord } from '../persons/entry';
import { createRecoveryCodes } from '../persons/recovery';
import { registerPasskey } from '../persons/register';
import type { Challenge } from './challenges';
import type { Context } from './context';
import { envelope, noteException, selfCarrier, takeFlow } from './flow';
import { isBoundKey, keyVerdict, needsHardwareKey } from './keyrule';
import { hashSecret } from './secrets';
import { HARDWARE_KEY_NEEDED, REGISTRATION_FAILED, WORD_UNUSABLE, Refused, readJson, textField } from './route';
import { flowCookie, openSession, sessionCookie } from './sessions';
import { registrationOptions, verifyRegistration, type VerifiedRegistration } from './webauthn';

// The options of a registration for a person, and the flow that keeps the challenge.
export async function registrationStarted(ctx: Context, person: { id: string; name: string; role: string }, flow: Omit<Challenge, 'challenge'>): Promise<Response> {
  const keys = await ctx.prisma.passkey.findMany({ where: { person_id: person.id, revoked_at: null }, select: { credential_id: true } });
  const options = await registrationOptions(ctx.console, person, needsHardwareKey(person.role), keys.map((key) => key.credential_id));
  const open = ctx.challenges.put(flow, options.challenge);
  return Response.json(options, { headers: { 'set-cookie': flowCookie(open.id) } });
}

// A person registers a key with the word of the setup or of an invitation.
export async function beginSetup(request: Request, ctx: Context, now = new Date()): Promise<Response> {
  await ctx.limits.admitWord(clientAddress(request));
  const word = textField(await readJson(request), 'wort', 64);
  const invitation = await ctx.prisma.invitation.findUnique({ where: { word_hash: hashSecret(word) }, include: { person: true } });
  // Unknown, used up or expired: one answer for all three, so that nobody learns which it was.
  if (!invitation || invitation.used_at !== null || invitation.expires_at <= now) throw new Refused(WORD_UNUSABLE);
  return registrationStarted(ctx, invitation.person, {
    kind: invitation.kind === 'bootstrap' ? 'bootstrap' : 'invite', personId: invitation.person_id, invitationId: invitation.id, recoveryCodeId: null,
  });
}

// Checks the answer of the browser and the rule of the role, and notes an exception where the switch is off.
async function acceptedKey(ctx: Context, flow: Challenge, response: RegistrationResponseJSON): Promise<{ key: VerifiedRegistration; person: PersonRecord }> {
  const row = flow.personId === null ? null : await ctx.prisma.person.findUnique({ where: { id: flow.personId } });
  if (!row) throw new Refused(WORD_UNUSABLE);
  const person = toRecord(row);
  const key = await verifyRegistration(ctx.console, flow.challenge, response);
  if (!key) throw new Refused(REGISTRATION_FAILED);
  const verdict = keyVerdict(person.role, isBoundKey(key.flags), ctx.console.requireHardwareKey);
  if (verdict === 'refused') throw new Refused(HARDWARE_KEY_NEEDED, 403);
  if (verdict === 'exception') await noteException(ctx, 'registration', person, key.flags, key.aaguid);
  return { key, person };
}

export async function finishSetup(request: Request, ctx: Context, now = new Date()): Promise<Response> {
  const flow = takeFlow(request, ctx, ['bootstrap', 'invite']);
  const { key, person } = await acceptedKey(ctx, flow, envelope(await readJson(request)).response as RegistrationResponseJSON);
  if (flow.invitationId === null) throw new Refused(WORD_UNUSABLE);
  await registerPasskey(ctx, { personId: person.id, invitationId: flow.invitationId, key }, selfCarrier(person), ctx.anchors, now);
  const session = await openSession(ctx, person.id, request.headers.get('user-agent'), now);
  const headers = { 'set-cookie': sessionCookie(session.token) };
  // Only the owner's setup brings the ten recovery codes: shown once, on this answer and nowhere else.
  if (flow.kind !== 'bootstrap') return Response.json({ ok: true }, { headers });
  const codes = await createRecoveryCodes(ctx, { personId: person.id }, selfCarrier(person), ctx.anchors, now);
  return Response.json({ codes }, { headers });
}
