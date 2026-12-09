import type { Prisma } from '../../generated/prisma/client';
import type { AnyRole, PersonState } from '../auth/keyrule';
import type { VerifiedRegistration } from '../auth/webauthn';
import { AdminError, type AdminDb } from '../devices/admin';
import { describeFailure } from '../../lib/failure';
import { appendLedger, type AnchorSource } from '../ledger/ledger';
import { lockPerson } from './lock';
import { actorOf, brief, type Carrier, type PersonRecord } from './entry';

// What an entry names of a key: the shape it was registered with, never its secret parts.
const passkeyOf = (key: VerifiedRegistration) => ({
  aaguid: key.aaguid,
  device_type: key.flags.credentialDeviceType,
  backed_up: key.flags.credentialBackedUp,
});

// The change of a registration, inside the transaction the caller opened under the person lock
// (persons/lock.ts): the entries stand from the pool — they commit on their own, so a refused
// change leaves the attempt in the chain — the key is stored, the word is used up, and an invited
// person wakes. The console's setup runs this in the transaction of its session (auth/setup.ts);
// a registration without a session opens its own transaction (registerPasskey).
export async function registerKey(
  tx: Prisma.TransactionClient,
  pool: AdminDb['pool'],
  args: { personId: string; invitationId: string; key: VerifiedRegistration },
  carrier: Carrier,
  anchors: AnchorSource,
  now = new Date(),
): Promise<void> {
  const row = await tx.person.findUnique({ where: { id: args.personId } });
  if (!row) throw new AdminError('Diese Person gibt es nicht.');
  // A locked person stores no key, whatever word they hold: the lock may have come while the key was being made.
  if (row.state === 'disabled') throw new AdminError('Diese Person ist gesperrt.');
  const person: PersonRecord = { id: row.id, name: row.name, role: row.role as AnyRole, state: row.state as PersonState };
  const passkey = passkeyOf(args.key);
  await appendLedger(pool, { kind: 'ADMIN', payload: { type: 'passkey_add', person: brief(person), passkey, ...actorOf(carrier) } }, anchors);
  if (row.state === 'invited') {
    await appendLedger(pool, { kind: 'ADMIN', payload: { type: 'person_enable', person: brief(person), ...actorOf(carrier) } }, anchors);
  }
  await tx.passkey.create({
    data: {
      person_id: row.id, credential_id: args.key.credentialId, public_key: args.key.publicKey, counter: BigInt(args.key.counter),
      transports: args.key.transports?.join(',') ?? null, aaguid: args.key.aaguid, device_type: passkey.device_type, backed_up: passkey.backed_up, created_at: now,
    },
  });
  // The word was used here, or by nobody: a second registration with the same word finds it used. It must still
  // be valid now, for it may have run out while the key was being made.
  const used = await tx.invitation.updateMany({
    where: { id: args.invitationId, person_id: row.id, used_at: null, expires_at: { gt: now } },
    data: { used_at: now },
  });
  if (used.count !== 1) throw new AdminError('Dieses Wort wurde bereits benutzt oder ist abgelaufen.');
  // Conditional: a way in that woke the person while this registration waited for the lock is not overwritten.
  if (row.state === 'invited') await tx.person.updateMany({ where: { id: row.id, state: 'invited' }, data: { state: 'active' } });
}

// A registration without a session, as a test or a tool completes a word: the change in one
// transaction under the person lock, like every other decision about a way into the account.
export async function registerPasskey(
  db: AdminDb,
  args: { personId: string; invitationId: string; key: VerifiedRegistration },
  carrier: Carrier,
  anchors: AnchorSource,
  now = new Date(),
): Promise<void> {
  const row = await db.prisma.person.findUnique({ where: { id: args.personId } });
  if (!row) throw new AdminError('Diese Person gibt es nicht.');
  if (row.state === 'disabled') throw new AdminError('Diese Person ist gesperrt.');
  try {
    await db.prisma.$transaction(
      async (tx) => {
        await lockPerson(tx, row.id);
        await registerKey(tx, db.pool, args, carrier, anchors, now);
      },
      // Waiting for the person lock (at most 5 s, lock_timeout) and the ledger append need more than the default.
      { timeout: 10_000 },
    );
  } catch (error) {
    if (error instanceof AdminError) throw error;
    throw new AdminError(`Der Passkey von „${row.name}“ wurde nicht gespeichert (${describeFailure(error)}). Der Versuch steht in der Kette.`);
  }
}
