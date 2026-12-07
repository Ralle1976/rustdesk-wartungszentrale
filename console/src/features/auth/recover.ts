import type { RegistrationResponseJSON } from '@simplewebauthn/server';
import { clientAddress } from '../devices/request';
import { recoverWithCode } from '../persons/recovery';
import type { Context } from './context';
import { envelope, noteException, selfCarrier, takeFlow } from './flow';
import { isBoundKey, keyVerdict } from './keyrule';
import { hashSecret } from './secrets';
import {
  CODE_UNUSABLE,
  HARDWARE_KEY_NEEDED,
  RECOVERY_DISABLED,
  REGISTRATION_FAILED,
  Refused,
  readJson,
  textField,
} from './route';
import { openSession, sessionCookie } from './sessions';
import { verifyRegistration } from './webauthn';
import { registrationStarted } from './setup';

// The owner's access back with a code: the code first, then a new key under the rule for every key of the owner.
export async function beginRecovery(request: Request, ctx: Context): Promise<Response> {
  if (!ctx.console.allowWebRecovery) throw new Refused(RECOVERY_DISABLED, 404);
  await ctx.limits.admitRecovery(clientAddress(request));
  const code = textField(await readJson(request), 'code', 64);
  const row = await ctx.prisma.recovery_code.findUnique({ where: { code_hash: hashSecret(code) }, include: { person: true } });
  // Unknown or used up, not the owner's, or the owner is switched off: one answer for all.
  if (!row || row.used_at !== null || row.person.role !== 'owner' || row.person.state !== 'active') throw new Refused(CODE_UNUSABLE);
  return registrationStarted(ctx, row.person, {
    kind: 'recovery', personId: row.person_id, invitationId: null, recoveryCodeId: row.id,
  });
}

export async function finishRecovery(request: Request, ctx: Context, now = new Date()): Promise<Response> {
  if (!ctx.console.allowWebRecovery) throw new Refused(RECOVERY_DISABLED, 404);
  await ctx.limits.admitRecovery(clientAddress(request));
  const flow = takeFlow(request, ctx, ['recovery']);
  if (flow.personId === null || flow.recoveryCodeId === null) throw new Refused(CODE_UNUSABLE);
  const row = await ctx.prisma.person.findUniqueOrThrow({ where: { id: flow.personId } });
  const key = await verifyRegistration(ctx.console, flow.challenge, envelope(await readJson(request)).response as RegistrationResponseJSON);
  if (!key) throw new Refused(REGISTRATION_FAILED);
  const verdict = keyVerdict('owner', isBoundKey(key.flags), ctx.console.requireHardwareKey);
  if (verdict === 'refused') throw new Refused(HARDWARE_KEY_NEEDED, 403);
  if (verdict === 'exception') await noteException(ctx, 'registration', row, key.flags, key.aaguid);
  const { codesLeft } = await recoverWithCode(ctx, { personId: row.id, recoveryCodeId: flow.recoveryCodeId, key }, selfCarrier(row), ctx.anchors, now);
  const session = await openSession(ctx, row.id, request.headers.get('user-agent'), now);
  return Response.json({ ok: true, codesLeft }, { headers: { 'set-cookie': sessionCookie(session.token) } });
}
