import type { AdminDb } from '../../src/features/devices/admin';
import type { VerifiedRegistration } from '../../src/features/auth/webauthn';
import type { AnchorSource } from '../../src/features/ledger/ledger';
import { bootstrapOwner } from '../../src/features/persons/admin';
import { commandLine, type Carrier, type PersonRecord } from '../../src/features/persons/entry';
import { registerPasskey } from '../../src/features/persons/register';

export const NOW = new Date('2026-11-26T10:00:00.000Z');
// The command line itself, under the account a container runs as.
export const LINE = commandLine('root');

// A registration as the WebAuthn module hands it over after a verified answer, with the flags of a bound key.
export const KEY: VerifiedRegistration = {
  credentialId: 'schluessel-1', publicKey: 'cHJ1ZWZ1bmc', counter: 0, transports: ['usb'],
  aaguid: '00000000-0000-0000-0000-000000000000', flags: { credentialDeviceType: 'singleDevice', credentialBackedUp: false },
};
export const key = (credentialId: string): VerifiedRegistration => ({ ...KEY, credentialId });

// A person acting for themselves, as the setup and the recovery hand a carrier over.
export const self = (person: PersonRecord): Carrier => ({ byId: person.id, by: person.name, byRole: person.role, osUser: null, verifiedAt: null });

// The id of the word of a person that was not used yet.
export async function openWord(db: AdminDb, personId: string): Promise<string> {
  return (await db.prisma.invitation.findFirstOrThrow({ where: { person_id: personId, used_at: null } })).id;
}

// The first owner with a key, as the setup leaves them: invited, registered, active.
export async function activeOwner(db: AdminDb, anchors: AnchorSource, name = 'Ralle'): Promise<PersonRecord> {
  const first = await bootstrapOwner(db, { name }, LINE, anchors, NOW);
  await registerPasskey(db, { personId: first.person.id, invitationId: await openWord(db, first.person.id), key: key('schluessel-1') }, self(first.person), anchors, NOW);
  return first.person;
}
