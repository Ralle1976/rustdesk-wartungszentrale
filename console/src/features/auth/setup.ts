import type { RegistrationResponseJSON } from '@simplewebauthn/server';
import { clientAddress } from '../devices/request';
import { toRecord, type PersonRecord } from '../persons/entry';
import { lockPerson } from '../persons/lock';
import { createRecoveryCodes } from '../persons/recovery';
import { registerKey } from '../persons/register';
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

// Checks the answer of the browser. The rule of the role is decided under the person lock (finishSetup), with the
// role as it is then: a promotion that commits while the answer travels would make a key that the old role accepted
// not enough for the new one.
async function acceptedKey(ctx: Context, flow: Challenge, response: RegistrationResponseJSON): Promise<{ key: VerifiedRegistration; person: PersonRecord }> {
  const row = flow.personId === null ? null : await ctx.prisma.person.findUnique({ where: { id: flow.personId } });
  if (!row) throw new Refused(WORD_UNUSABLE);
  const person = toRecord(row);
  const key = await verifyRegistration(ctx.console, flow.challenge, response);
  if (!key) throw new Refused(REGISTRATION_FAILED);
  return { key, person };
}

export async function finishSetup(request: Request, ctx: Context, now = new Date()): Promise<Response> {
  const flow = takeFlow(request, ctx, ['bootstrap', 'invite']);
  const { key, person } = await acceptedKey(ctx, flow, envelope(await readJson(request)).response as RegistrationResponseJSON);
  if (flow.invitationId === null) throw new Refused(WORD_UNUSABLE);
  const invitationId = flow.invitationId;
  // The decision about the key moves under the lock of the person, like the passkey sign-in and the domain login:
  // a lock or a reset of the person that commits while the answer travels turns this setup away, and one that
  // commits afterwards ends the session this setup opens. Person and word are read again under the lock, because
  // the first read happened before it and may be stale. The lock rides the transaction of the session insert
  // (persons/lock.ts), not a connection of the chain pool: the ledger append still gets its connection.
  const session = await ctx.prisma.$transaction(
    async (tx) => {
      await lockPerson(tx, person.id);
      const current = await tx.person.findUnique({ where: { id: person.id } });
      // The same answer as a word that is unknown, used up or expired: nobody learns which it was.
      if (!current || current.state === 'disabled') throw new Refused(WORD_UNUSABLE);
      // The rule of the role is decided here, with the role as it is now: a promotion that commits while the setup
      // waits would otherwise store the key the old role accepted. An exception is noted where the switch is off.
      const verdict = keyVerdict(current.role, isBoundKey(key.flags), ctx.console.requireHardwareKey);
      if (verdict === 'refused') throw new Refused(HARDWARE_KEY_NEEDED, 403);
      if (verdict === 'exception') await noteException(ctx, 'registration', current, key.flags, key.aaguid);
      // The word is decided here, under the lock: a second setup that lost the race for the same word reads it as
      // used and gets the refusal text instead of the generic failure of registerKey.
      const word = await tx.invitation.findUnique({ where: { id: invitationId } });
      if (!word || word.person_id !== person.id || word.used_at !== null || word.expires_at <= now) throw new Refused(WORD_UNUSABLE);
      await registerKey(tx, ctx.pool, { personId: person.id, invitationId, key }, selfCarrier(toRecord(current)), ctx.anchors, now);
      return openSession({ prisma: tx }, person.id, request.headers.get('user-agent'), now);
    },
    // The transaction waits for the person lock at most 5 s (lock_timeout); the default of 5 s is too tight for that.
    { timeout: 10_000 },
  );
  const headers = { 'set-cookie': sessionCookie(session.token) };
  // Only the owner's setup brings the ten recovery codes: shown once, on this answer and nowhere else.
  if (flow.kind !== 'bootstrap') return Response.json({ ok: true }, { headers });
  const codes = await createRecoveryCodes(ctx, { personId: person.id }, selfCarrier(person), ctx.anchors, now);
  return Response.json({ codes }, { headers });
}
