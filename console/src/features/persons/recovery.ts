import { RECOVERY_CODES, hashSecret, newCode } from '../auth/secrets';
import type { VerifiedRegistration } from '../auth/webauthn';
import { AdminError, type AdminDb } from '../devices/admin';
import { describeFailure } from '../../lib/failure';
import { appendLedger, type AnchorSource } from '../ledger/ledger';
import { actorOf, brief, type Carrier, type PersonRecord } from './entry';

const ownerOf = async (db: AdminDb, personId: string): Promise<PersonRecord> => {
  const person = await db.prisma.person.findUnique({ where: { id: personId } });
  // The codes are the owner's.
  if (!person || person.role !== 'owner') throw new AdminError('Wiederherstellungscodes gibt es nur für den Eigentümer.');
  return { id: person.id, name: person.name, role: 'owner', state: person.state === 'active' ? 'active' : 'disabled' };
};

// Ten codes for the owner, made at the setup. The caller shows them once; only their hashes are stored, and the
// chain gets the count, never a code or its hash.
export async function createRecoveryCodes(db: AdminDb, args: { personId: string }, carrier: Carrier, anchors: AnchorSource, now = new Date()): Promise<string[]> {
  const person = await ownerOf(db, args.personId);
  const codes = Array.from({ length: RECOVERY_CODES }, newCode);
  await appendLedger(db.pool, { kind: 'ADMIN', payload: { type: 'recovery_codes_created', person: brief(person), count: codes.length, ...actorOf(carrier) } }, anchors);
  await db.prisma.recovery_code.createMany({ data: codes.map((code) => ({ person_id: person.id, code_hash: hashSecret(code), created_at: now })) });
  return codes;
}

// The codes of the owner that were not used yet.
export async function codesLeft(db: AdminDb, personId: string): Promise<number> {
  return db.prisma.recovery_code.count({ where: { person_id: personId, used_at: null } });
}

// The owner's access back: the code is used up and a new key is stored, under the rule for every key of the owner.
export async function recoverWithCode(
  db: AdminDb,
  args: { personId: string; recoveryCodeId: string; key: VerifiedRegistration },
  carrier: Carrier,
  anchors: AnchorSource,
  now = new Date(),
): Promise<{ codesLeft: number }> {
  const person = await ownerOf(db, args.personId);
  // A switched-off owner stays off: switching them off was a deliberate change with its own entry.
  if (person.state !== 'active') throw new AdminError('Der Eigentümer ist gesperrt. Die Wiederherstellung setzt eine freigeschaltete Person voraus.');
  const left = (await codesLeft(db, person.id)) - 1;
  const key = args.key;
  const passkey = { aaguid: key.aaguid, device_type: key.flags.credentialDeviceType, backed_up: key.flags.credentialBackedUp };
  await appendLedger(db.pool, { kind: 'ADMIN', payload: { type: 'recovery', person: brief(person), passkey, codes_left: left, ...actorOf(carrier) } }, anchors);
  try {
    await db.prisma.$transaction(async (tx) => {
      // The code is used up here, or by nobody.
      const used = await tx.recovery_code.updateMany({ where: { id: args.recoveryCodeId, person_id: person.id, used_at: null }, data: { used_at: now } });
      if (used.count !== 1) throw new AdminError('Dieser Wiederherstellungscode wurde bereits benutzt.');
      await tx.passkey.create({
        data: {
          person_id: person.id, credential_id: key.credentialId, public_key: key.publicKey, counter: BigInt(key.counter),
          transports: key.transports?.join(',') ?? null, aaguid: key.aaguid, device_type: passkey.device_type, backed_up: passkey.backed_up, created_at: now,
        },
      });
    });
  } catch (error) {
    if (error instanceof AdminError) throw error;
    throw new AdminError(`Der Passkey von „${person.name}“ wurde nicht gespeichert (${describeFailure(error)}). Der Versuch steht in der Kette.`);
  }
  return { codesLeft: left };
}
