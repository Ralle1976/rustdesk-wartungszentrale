import { randomUUID } from 'node:crypto';
import type { Prisma } from '../../generated/prisma/client';
import { ALL_ROLES, mayChange, type AnyRole } from '../auth/keyrule';
import { WORD_MS, hashSecret, newWord } from '../auth/secrets';
import { AdminError, type AdminDb } from '../devices/admin';
import { describeFailure, isLockWaitTimeout } from '../../lib/failure';
import { appendLedger, type AnchorSource } from '../ledger/ledger';
import { actorOf, brief, toRecord, type Carrier, type PersonRecord } from './entry';
import { lockPerson } from './lock';

// A person and the word with which they register their key. The word exists in the memory of the call and nowhere else.
export type Worded = { person: PersonRecord; word: string; expiresAt: Date };
export type PersonRow = PersonRecord & { keys: number; codesLeft: number | null };

const unusedKeys = { revoked_at: null };
const looksLikeUuid = (value: string): boolean => /^[0-9a-f-]{36}$/i.test(value);

// Why a name is not stored as given, or null when it may be: trimmed, 1 to 100 characters, none of them a control character.
export function nameProblem(name: string): string | null {
  const trimmed = name.trim();
  if (trimmed === '' || Array.from(trimmed).length > 100 || /\p{Cc}/u.test(trimmed)) {
    return 'Der Name muss 1 bis 100 Zeichen haben und keine Steuerzeichen enthalten.';
  }
  return null;
}

// A name as it is stored.
export function cleanName(name: string): string {
  const problem = nameProblem(name);
  if (problem) throw new AdminError(problem);
  return name.trim();
}

// The person who carries a change to persons: known, active, and an owner or an admin.
export async function requireCarrier(db: AdminDb, carrier: Carrier): Promise<void> {
  if (carrier.byId === null || carrier.byRole === null || !mayChange(carrier.byRole)) throw new AdminError('Nur ein Eigentümer oder Admin darf Personen ändern.');
  const person = looksLikeUuid(carrier.byId) ? await db.prisma.person.findUnique({ where: { id: carrier.byId } }) : null;
  if (!person || person.state !== 'active' || !mayChange(person.role)) {
    throw new AdminError(`„${carrier.by ?? ''}“ ist keine aktive Person, die Personen ändern darf.`);
  }
}

// The person named with --by on the command line.
export async function carrierNamed(db: AdminDb, name: string, osUser: string): Promise<Carrier> {
  const person = await db.prisma.person.findUnique({ where: { name: name.trim() } });
  if (!person) throw new AdminError(`Es gibt keine Person mit dem Namen „${name.trim()}“.`);
  const carrier: Carrier = { byId: person.id, by: person.name, byRole: person.role as AnyRole, osUser, verifiedAt: null };
  await requireCarrier(db, carrier);
  return carrier;
}

// Makes a person without a key and a word for the setup page. The ledger entry comes first; fails the person, the
// entry stays as the record of the attempt.
async function invite(db: AdminDb, args: { name: string; role: AnyRole }, kind: 'bootstrap' | 'invite', carrier: Carrier, anchors: AnchorSource, now: Date): Promise<Worded> {
  const id = randomUUID();
  const entry = await appendLedger(db.pool, {
    kind: 'ADMIN', payload: { type: 'person_add', person: { id, name: args.name, role: args.role }, ...actorOf(carrier) },
  }, anchors);
  const word = newWord();
  const expiresAt = new Date(now.getTime() + WORD_MS);
  try {
    await db.prisma.$transaction([
      db.prisma.person.create({ data: { id, name: args.name, role: args.role, state: 'invited', created_at: now } }),
      db.prisma.invitation.create({ data: { kind, person_id: id, word_hash: hashSecret(word), created_at: now, expires_at: expiresAt } }),
    ]);
  } catch (error) {
    throw new AdminError(`Die Person „${args.name}“ wurde nicht gespeichert (${describeFailure(error)}). Der Versuch steht in der Kette als Eintrag ${entry.seq}.`);
  }
  return { person: { id, name: args.name, role: args.role, state: 'invited' }, word, expiresAt };
}

// The first owner, with the one-time word of the setup. There is one owner.
export async function bootstrapOwner(db: AdminDb, args: { name: string }, carrier: Carrier, anchors: AnchorSource, now = new Date()): Promise<Worded> {
  const name = cleanName(args.name);
  const owner = await db.prisma.person.findFirst({ where: { role: 'owner' } });
  if (owner) throw new AdminError(`Es gibt bereits einen Eigentümer („${owner.name}“). Einen zweiten gibt es nicht.`);
  return invite(db, { name, role: 'owner' }, 'bootstrap', carrier, anchors, now);
}

// A further person: admin, technician, auditor or observer. The owner comes from person bootstrap alone.
export async function addPerson(db: AdminDb, args: { name: string; role: string }, carrier: Carrier, anchors: AnchorSource, now = new Date()): Promise<Worded> {
  const name = cleanName(args.name);
  const role = args.role.trim() as AnyRole;
  // The same roles as the users page offers, so that the command line is not the narrower way in.
  if (role === 'owner' || !ALL_ROLES.includes(role)) {
    throw new AdminError('Die Rolle muss admin, technician, auditor oder observer sein. Den Eigentümer legt person bootstrap an.');
  }
  await requireCarrier(db, carrier);
  return invite(db, { name, role }, 'invite', carrier, anchors, now);
}

// Whether a person has a way back in: a key or an SSO link that counts, or a word that is still open. The lock lets
// the open words expire, so a word that is still open on a locked person was issued after the lock, on purpose —
// the way back the error message of a refused unlock names.
async function waysBack(tx: Prisma.TransactionClient, person: PersonRecord, now: Date): Promise<boolean> {
  const [keys, links, words] = await Promise.all([
    tx.passkey.count({ where: { person_id: person.id, revoked_at: null } }),
    tx.sso_identity.count({ where: { person_id: person.id, revoked_at: null } }),
    tx.invitation.count({ where: { person_id: person.id, used_at: null, expires_at: { gt: now } } }),
  ]);
  return keys > 0 || links > 0 || (person.state === 'disabled' && words > 0);
}

// What the command says when the wait for the lock of a person ran out of time: the reason, and that nothing changed.
const LOCK_WAIT_SENTENCE =
  'Ein anderer Vorgang bearbeitet diese Person gerade, zum Beispiel eine Anmeldung. Der Befehl hat 5 Sekunden gewartet ' +
  'und nichts verändert. Bitte später wiederholen.';

// Prisma wraps the timeout of its raw query (lib/failure.ts, isLockWaitTimeout): the operator gets the sentence.
async function takePersonLock(tx: Prisma.TransactionClient, personId: string): Promise<void> {
  try {
    await lockPerson(tx, personId);
  } catch (error) {
    if (isLockWaitTimeout(error)) throw new AdminError(LOCK_WAIT_SENTENCE);
    throw error;
  }
}

// Switches a person off or on, under the lock of the person as the console does it (admin/userState.ts): a sign-in
// that waits for the same lock cannot open a session this decision does not see. Switching off ends the sessions,
// lets the open words of the person expire and leaves the keys: the lock itself is reversible, the keys are the
// person's proof and stay until they are reset. The owner cannot be switched off.
export async function setPersonState(
  db: AdminDb,
  args: { personId: string; state: 'active' | 'disabled' },
  carrier: Carrier,
  anchors: AnchorSource,
  now = new Date(),
): Promise<PersonRecord> {
  await requireCarrier(db, carrier);
  return db.prisma.$transaction(
    async (tx) => {
      await takePersonLock(tx, args.personId);
      // Read under the lock: the state the checks name is the state the change below is conditional on.
      const row = looksLikeUuid(args.personId) ? await tx.person.findUnique({ where: { id: args.personId } }) : null;
      if (!row) throw new AdminError('Diese Person gibt es nicht.');
      const person = toRecord(row);
      if (person.role === 'owner' && args.state === 'disabled') throw new AdminError('Den Eigentümer lässt sich nicht sperren. Der Weg zurück für den Eigentümer sind die Wiederherstellungscodes.');
      if (person.state === args.state) throw new AdminError(`„${person.name}“ ist bereits ${args.state === 'active' ? 'freigeschaltet' : 'gesperrt'}.`);
      if (args.state === 'active' && !(await waysBack(tx, person, now))) {
        throw new AdminError(`„${person.name}“ hat keinen Passkey, keine SSO-Verknüpfung und kein offenes Einrichtungswort. Mit „Passkey zurücksetzen“ ein neues Wort ausgeben und dann freischalten.`);
      }
      // Counted under the lock: a sign-in that won the lock first opened its session, and this count names it.
      const sessionsEnded =
        args.state === 'disabled' ? await tx.console_session.count({ where: { person_id: person.id, ended_at: null } }) : 0;
      const entry = await appendLedger(db.pool, {
        kind: 'ADMIN',
        payload: {
          type: args.state === 'active' ? 'person_enable' : 'person_disable',
          person: brief(person),
          ...(args.state === 'disabled' ? { sessions_ended: sessionsEnded } : {}),
          ...actorOf(carrier),
        },
      }, anchors);
      // Conditional: the row changes only while it shows the state this command saw. The entry stays as the record
      // of the attempt.
      const changed = await tx.person.updateMany({ where: { id: person.id, state: person.state }, data: { state: args.state } });
      if (changed.count !== 1) throw new AdminError(`„${person.name}“ ist zwischenzeitlich anders verändert worden. Der Versuch steht in der Kette als Eintrag ${entry.seq}.`);
      if (args.state === 'disabled') {
        await tx.invitation.updateMany({ where: { person_id: person.id, used_at: null }, data: { expires_at: now } });
        await tx.console_session.updateMany({ where: { person_id: person.id, ended_at: null }, data: { ended_at: now } });
      }
      return { ...person, state: args.state };
    },
    // The transaction has to outlive every wait it can run into: the person lock (5 s, lock_timeout), the lock of
    // the appends (5 s) and the answer of the anchor source (5 s). Ended earlier, it would close after the entry of
    // the chain stands and before the row follows it.
    { timeout: 20_000 },
  );
}

// Withdraws every key of the person, ends their sessions, withdraws every open setup word and gives a new word for
// the setup page — under the person lock, like the console. The owner keeps the keys: for the owner there are the
// recovery codes.
export async function resetPasskey(db: AdminDb, args: { personId: string }, carrier: Carrier, anchors: AnchorSource, now = new Date()): Promise<Worded> {
  await requireCarrier(db, carrier);
  const row = looksLikeUuid(args.personId) ? await db.prisma.person.findUnique({ where: { id: args.personId } }) : null;
  if (!row) throw new AdminError('Diese Person gibt es nicht.');
  const person = toRecord(row);
  if (person.role === 'owner') throw new AdminError('Den Passkey des Eigentümers setzt nichts zurück. Der Eigentümer kommt mit einem Wiederherstellungscode zurück.');
  const word = newWord();
  const expiresAt = new Date(now.getTime() + WORD_MS);
  await db.prisma.$transaction(
    async (tx) => {
      await lockPerson(tx, person.id);
      // Counted under the lock: keys that appear in between are keys the reset still withdraws, and the entry names
      // exactly the number it withdrew.
      const revoked = await tx.passkey.count({ where: { person_id: person.id, ...unusedKeys } });
      await appendLedger(db.pool, { kind: 'ADMIN', payload: { type: 'passkey_reset', person: brief(person), revoked, ...actorOf(carrier) } }, anchors);
      await tx.passkey.updateMany({ where: { person_id: person.id, ...unusedKeys }, data: { revoked_at: now } });
      // An open setup word is a way in: `used_at` and not `expires_at`, because a setup that read its word before this
      // reset carries its own `now`. The word this reset hands out is created after, so it stays open.
      await tx.invitation.updateMany({ where: { person_id: person.id, used_at: null }, data: { used_at: now } });
      await tx.invitation.create({ data: { kind: 'invite', person_id: person.id, word_hash: hashSecret(word), created_at: now, expires_at: expiresAt } });
      // A session ends with the key it was opened with.
      await tx.console_session.updateMany({ where: { person_id: person.id, ended_at: null }, data: { ended_at: now } });
    },
    // Waiting for the person lock (at most 5 s, lock_timeout) and the ledger append need more than the default.
    { timeout: 10_000 },
  );
  return { person, word, expiresAt };
}

// The persons for the page, with the keys that count and, for the owner, the codes that are left.
export async function listPersons(db: AdminDb): Promise<PersonRow[]> {
  const [persons, keys, codes] = await Promise.all([
    db.prisma.person.findMany({ orderBy: { name: 'asc' } }),
    db.prisma.passkey.groupBy({ by: ['person_id'], where: unusedKeys, _count: { _all: true } }),
    db.prisma.recovery_code.groupBy({ by: ['person_id'], where: { used_at: null }, _count: { _all: true } }),
  ]);
  const count = (rows: { person_id: string; _count: { _all: number } }[], id: string): number => rows.find((row) => row.person_id === id)?._count._all ?? 0;
  return persons.map((row) => {
    const person = toRecord(row);
    return { ...person, keys: count(keys, person.id), codesLeft: person.role === 'owner' ? count(codes, person.id) : null };
  });
}
