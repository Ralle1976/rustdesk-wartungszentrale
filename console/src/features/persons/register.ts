import type { AnyRole, PersonState } from '../auth/keyrule';
import type { VerifiedRegistration } from '../auth/webauthn';
import { AdminError, type AdminDb } from '../devices/admin';
import { describeFailure } from '../../lib/failure';
import { appendLedger, type AnchorSource } from '../ledger/ledger';
import { actorOf, brief, type Carrier, type PersonRecord } from './entry';

// Stores a verified key and uses up the word it was registered with. An invited person becomes active by the first
// key. The ledger entries come first, the change after them, in one transaction.
export async function registerPasskey(
  db: AdminDb,
  args: { personId: string; invitationId: string; key: VerifiedRegistration },
  carrier: Carrier,
  anchors: AnchorSource,
  now = new Date(),
): Promise<void> {
  const row = await db.prisma.person.findUnique({ where: { id: args.personId } });
  if (!row) throw new AdminError('Diese Person gibt es nicht.');
  // A locked person stores no key, whatever word they hold: the lock may have come while the key was being made.
  if (row.state === 'disabled') throw new AdminError('Diese Person ist gesperrt.');
  const person: PersonRecord = { id: row.id, name: row.name, role: row.role as AnyRole, state: row.state as PersonState };
  const key = args.key;
  const passkey = { aaguid: key.aaguid, device_type: key.flags.credentialDeviceType, backed_up: key.flags.credentialBackedUp };
  await appendLedger(db.pool, { kind: 'ADMIN', payload: { type: 'passkey_add', person: brief(person), passkey, ...actorOf(carrier) } }, anchors);
  if (row.state === 'invited') {
    await appendLedger(db.pool, { kind: 'ADMIN', payload: { type: 'person_enable', person: brief(person), ...actorOf(carrier) } }, anchors);
  }
  try {
    await db.prisma.$transaction(async (tx) => {
      await tx.passkey.create({
        data: {
          person_id: row.id, credential_id: key.credentialId, public_key: key.publicKey, counter: BigInt(key.counter),
          transports: key.transports?.join(',') ?? null, aaguid: key.aaguid, device_type: passkey.device_type, backed_up: passkey.backed_up, created_at: now,
        },
      });
      // The word was used here, or by nobody: a second registration with the same word finds it used. It must still
      // be valid now, for it may have run out while the key was being made.
      const used = await tx.invitation.updateMany({
        where: { id: args.invitationId, person_id: row.id, used_at: null, expires_at: { gt: now } },
        data: { used_at: now },
      });
      if (used.count !== 1) throw new AdminError('Dieses Wort wurde bereits benutzt oder ist abgelaufen.');
      if (row.state === 'invited') await tx.person.update({ where: { id: row.id }, data: { state: 'active' } });
    });
  } catch (error) {
    if (error instanceof AdminError) throw error;
    throw new AdminError(`Der Passkey von „${row.name}“ wurde nicht gespeichert (${describeFailure(error)}). Der Versuch steht in der Kette.`);
  }
}
