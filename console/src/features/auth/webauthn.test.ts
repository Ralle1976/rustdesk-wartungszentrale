import { afterEach, describe, expect, it, vi } from 'vitest';
import { assertionOptions, registrationOptions, toCredential, verifyAssertion, verifyRegistration, type RelyingParty } from './webauthn';

const RP: RelyingParty = { rpName: 'Wartungszentrale', rpId: 'localhost', origin: 'http://localhost:3100' };
const PERSON = { id: '6d0e4f3a-9a6b-4c3d-9f0e-1a2b3c4d5e6f', name: 'Ralle' };

describe('webauthn', () => {
  afterEach(() => vi.restoreAllMocks());

  it('registrationOptions_requiresAResidentKeyAndUserVerification', async () => {
    const options = await registrationOptions(RP, PERSON, true, ['a2V5']);
    expect(options).toMatchObject({
      rp: { id: 'localhost', name: 'Wartungszentrale' },
      user: { name: 'Ralle' },
      excludeCredentials: [{ id: 'a2V5' }],
      // For owner and admin: no platform authenticator, a key that lives in the authenticator, and a verification.
      authenticatorSelection: { authenticatorAttachment: 'cross-platform', residentKey: 'required', userVerification: 'required' },
    });
    expect(options.challenge).toMatch(/^[A-Za-z0-9_-]{16,}$/);
  });

  it('registrationOptions_letsOtherRolesUseAnyAuthenticator', async () => {
    const options = await registrationOptions(RP, PERSON, false, []);
    expect(options.authenticatorSelection).toMatchObject({ residentKey: 'required', userVerification: 'required' });
    expect(options.authenticatorSelection?.authenticatorAttachment).toBeUndefined();
    expect(options.excludeCredentials).toEqual([]);
    // Every call has a challenge of its own.
    expect(options.challenge).not.toBe((await registrationOptions(RP, PERSON, false, [])).challenge);
  });

  it('assertionOptions_requiresUserVerificationAndNamesTheKeysGiven', async () => {
    expect(await assertionOptions(RP)).toMatchObject({ rpId: 'localhost', userVerification: 'required' });
    expect((await assertionOptions(RP)).allowCredentials).toBeUndefined();
    expect(await assertionOptions(RP, ['a2V5'])).toMatchObject({ allowCredentials: [{ id: 'a2V5' }] });
  });

  it('verifyRegistration_refusesWhatIsNoAnswer', async () => {
    const log = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(await verifyRegistration(RP, 'herausforderung', {} as never)).toBeNull();
    // The line names the library and a code, never what the browser sent.
    expect(String(log.mock.calls.flat().join(' '))).toMatch(/^registration refused: \w+/);
  });

  it('toCredential_andVerifyAssertion_restoreAStoredKeyAndRefuseWhatIsNoAnswer', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const credential = toCredential({ credential_id: 'a2V5', public_key: Buffer.from('oeffentlich').toString('base64url'), counter: 3n });
    expect(credential).toEqual({ id: 'a2V5', publicKey: new Uint8Array(Buffer.from('oeffentlich')), counter: 3 });
    expect(await verifyAssertion(RP, 'herausforderung', {} as never, credential)).toBeNull();
  });
});
