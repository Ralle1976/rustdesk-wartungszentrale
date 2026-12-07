import {
  generateAuthenticationOptions, generateRegistrationOptions, verifyAuthenticationResponse, verifyRegistrationResponse,
} from '@simplewebauthn/server';
import type { AuthenticationResponseJSON, RegistrationResponseJSON, WebAuthnCredential } from '@simplewebauthn/server';
import { describeFailure } from '../../lib/failure';
import type { KeyFlags } from './keyrule';

// The console as the WebAuthn library sees it: a name, the host name the passkeys belong to, the origin the browser shows.
export type RelyingParty = { rpName: string; rpId: string; origin: string };

// What a verified registration gives: the key to store and the signed flags for the rule of the role.
export type VerifiedRegistration = {
  credentialId: string;
  publicKey: string;
  counter: number;
  transports: string[] | null;
  aaguid: string;
  flags: KeyFlags;
};

// What a verified assertion gives: the counter to store and the signed flags.
export type VerifiedAssertion = { credentialId: string; newCounter: number; flags: KeyFlags };

// residentKey: the key lives in the authenticator, so signing in needs no user name.
// userVerification: possession and a PIN or biometrics, two factors in one step. Both are required, never preferred.
const authenticatorSelection = (hardware: boolean) => ({
  // For owner and admin only an authenticator that is not the platform is offered. The attachment is a request to
  // the browser and not signed; the signed flags are checked after the registration (keyrule.ts).
  ...(hardware ? { authenticatorAttachment: 'cross-platform' as const } : {}),
  residentKey: 'required' as const,
  userVerification: 'required' as const,
});

const named = (ids: string[]) => ids.map((id) => ({ id }));

// The options of a registration. excludeCredentials: an authenticator that holds a key of this person already refuses.
export async function registrationOptions(rp: RelyingParty, person: { id: string; name: string }, hardware: boolean, exclude: string[]) {
  return generateRegistrationOptions({
    rpName: rp.rpName,
    rpID: rp.rpId,
    // The id of the user is the id of the person: the same for every key of the person.
    userID: new TextEncoder().encode(person.id),
    userName: person.name,
    userDisplayName: person.name,
    excludeCredentials: named(exclude),
    authenticatorSelection: authenticatorSelection(hardware),
  });
}

// The options of a sign-in, and of a fresh confirmation with the keys of the person. Without keys given, the
// authenticator shows its own list of passkeys for this console.
export async function assertionOptions(rp: RelyingParty, allow: string[] = []) {
  return generateAuthenticationOptions({
    rpID: rp.rpId,
    userVerification: 'required',
    ...(allow.length === 0 ? {} : { allowCredentials: named(allow) }),
  });
}

// A stored key in the form the verification reads.
export function toCredential(row: { credential_id: string; public_key: string; counter: bigint }): WebAuthnCredential {
  return { id: row.credential_id, publicKey: new Uint8Array(Buffer.from(row.public_key, 'base64url')), counter: Number(row.counter) };
}

// null for everything that is not a valid, verified answer. The reason stays out: name and code only, because the
// message of a library can quote what the browser sent.
const refused = (what: string, error: unknown): null => {
  console.warn(`${what} refused: ${describeFailure(error)}`);
  return null;
};

export async function verifyRegistration(rp: RelyingParty, challenge: string, response: RegistrationResponseJSON): Promise<VerifiedRegistration | null> {
  try {
    const result = await verifyRegistrationResponse({
      response, expectedChallenge: challenge, expectedOrigin: rp.origin, expectedRPID: rp.rpId, requireUserVerification: true,
    });
    if (!result.verified) return null;
    const { credential, aaguid, credentialDeviceType, credentialBackedUp } = result.registrationInfo;
    return {
      credentialId: credential.id,
      publicKey: Buffer.from(credential.publicKey).toString('base64url'),
      counter: credential.counter,
      transports: credential.transports ?? null,
      aaguid,
      flags: { credentialDeviceType, credentialBackedUp },
    };
  } catch (error) {
    return refused('registration', error);
  }
}

// The library refuses an assertion whose counter did not move: a recorded answer cannot be played back.
export async function verifyAssertion(
  rp: RelyingParty,
  challenge: string,
  response: AuthenticationResponseJSON,
  credential: WebAuthnCredential,
): Promise<VerifiedAssertion | null> {
  try {
    const result = await verifyAuthenticationResponse({
      response, expectedChallenge: challenge, expectedOrigin: rp.origin, expectedRPID: rp.rpId, credential, requireUserVerification: true,
    });
    if (!result.verified) return null;
    const { credentialID, newCounter, credentialDeviceType, credentialBackedUp } = result.authenticationInfo;
    return { credentialId: credentialID, newCounter, flags: { credentialDeviceType, credentialBackedUp } };
  } catch (error) {
    return refused('assertion', error);
  }
}
