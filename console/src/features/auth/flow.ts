import type { AuthenticationResponseJSON, RegistrationResponseJSON } from '@simplewebauthn/server';
import { appendLedger } from '../ledger/ledger';
import { actorOf, brief, type Carrier } from '../persons/entry';
import type { Challenge, ChallengeKind } from './challenges';
import type { Context } from './context';
import type { KeyFlags } from './keyrule';
import { FLOW_EXPIRED, REGISTRATION_FAILED, Refused } from './route';
import { FLOW_COOKIE, cookieValue } from './sessions';

// The flow of the request: the cookie names it, and the store gives its challenge up once.
export function takeFlow(request: Request, ctx: Context, kinds: ChallengeKind[]): Challenge {
  const id = cookieValue(request.headers.get('cookie'), FLOW_COOKIE);
  const flow = id !== null && /^[0-9a-f]{32}$/.test(id) ? ctx.challenges.take(id) : null;
  if (!flow || !kinds.includes(flow.kind)) throw new Refused(FLOW_EXPIRED);
  return flow;
}

// The envelope of the browser's answer: an object with the id of the key and a response. The WebAuthn library
// checks the rest and refuses what is malformed.
export function envelope(body: Record<string, unknown>): { id: string; response: RegistrationResponseJSON | AuthenticationResponseJSON } {
  const { id, response } = body;
  if (typeof id !== 'string' || id === '' || id.length > 1024 || typeof response !== 'object' || response === null) {
    throw new Refused(REGISTRATION_FAILED);
  }
  return { id, response: response as RegistrationResponseJSON | AuthenticationResponseJSON };
}

// The signed facts of a key as they were stored at the registration.
export const storedFlags = (row: { device_type: string; backed_up: boolean }): KeyFlags =>
  ({ credentialDeviceType: row.device_type as KeyFlags['credentialDeviceType'], credentialBackedUp: row.backed_up });

// A person who acts for themselves: at the setup, at a recovery.
export function selfCarrier(person: { id: string; name: string; role: string }): Carrier {
  return { byId: person.id, by: person.name, byRole: person.role as Carrier['byRole'], osUser: null, verifiedAt: null };
}

// An exception from the hardware key rule while REQUIRE_HARDWARE_KEY is off: an entry in the chain, and a warning line.
export async function noteException(
  ctx: Context,
  during: 'registration' | 'login' | 'confirmation',
  person: { id: string; name: string; role: string },
  flags: KeyFlags,
  aaguid: string,
): Promise<void> {
  await appendLedger(ctx.pool, {
    kind: 'ADMIN',
    payload: {
      type: 'hardware_key_exception', during, person: brief(person),
      passkey: { aaguid, device_type: flags.credentialDeviceType, backed_up: flags.credentialBackedUp }, ...actorOf(selfCarrier(person)),
    },
  }, ctx.anchors);
  console.warn(`hardware key exception: ${person.name} (${person.role}) ${during} with a key that may synchronise, REQUIRE_HARDWARE_KEY is off on this server`);
}
