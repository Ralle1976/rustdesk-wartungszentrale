import { userInfo } from 'node:os';
import { AdminError, type AdminDb } from '../features/devices/admin';
import type { AnchorSource } from '../features/ledger/ledger';
import { addPerson, bootstrapOwner, carrierNamed, listPersons, resetPasskey, setPersonState, type Worded } from '../features/persons/admin';
import { commandLine, toRecord } from '../features/persons/entry';
import { table } from './table';

// The word is printed once, here and nowhere else; the person gets it through a channel of its own.
const issued = (what: string, done: Worded): string =>
  `${what}: ${done.person.name} (${done.person.role}). Einrichtungswort: ${done.word}\nGültig bis ${done.expiresAt.toISOString()} (15 Minuten), einmalig. Auf /einrichtung eingeben.`;

export async function personBootstrap(db: AdminDb, command: { name: string }, anchors: AnchorSource): Promise<string> {
  // The command line itself acts: nobody is signed in, and the owner exists only after this call.
  return issued('Eigentümer angelegt', await bootstrapOwner(db, command, commandLine(userInfo().username), anchors));
}

export async function personAdd(db: AdminDb, command: { personName: string; role: string; by: string }, anchors: AnchorSource): Promise<string> {
  // The account of the operating system comes from the system, never from an argument.
  const carrier = await carrierNamed(db, command.by, userInfo().username);
  return issued('Person angelegt', await addPerson(db, { name: command.personName, role: command.role }, carrier, anchors));
}

export async function personList(db: AdminDb): Promise<string> {
  const persons = await listPersons(db);
  return table(
    ['Name', 'Rolle', 'Zustand', 'Schlüssel', 'Codes'],
    persons.map((person) => [
      person.name, person.role, person.state, String(person.keys),
      person.codesLeft === null ? '–' : String(person.codesLeft),
    ]),
  );
}

// The change hits the person named on the command line; the rules live in the person admin, as on the users page.
async function personByName(db: AdminDb, name: string) {
  const row = await db.prisma.person.findUnique({ where: { name: name.trim() } });
  if (!row) throw new AdminError(`Es gibt keine Person mit dem Namen „${name.trim()}“.`);
  return toRecord(row);
}

export async function personLock(db: AdminDb, command: { personName: string; by: string }, anchors: AnchorSource): Promise<string> {
  const carrier = await carrierNamed(db, command.by, userInfo().username);
  const person = await personByName(db, command.personName);
  const changed = await setPersonState(db, { personId: person.id, state: 'disabled' }, carrier, anchors);
  return `Person „${changed.name}“ ist gesperrt. Ihre Sitzungen sind beendet, offene Einrichtungsworte verfallen, ihre Schlüssel bleiben. Mit „person unlock“ und einem neuen Wort aus „person passkey-reset“ kommt die Person zurück.`;
}

export async function personUnlock(db: AdminDb, command: { personName: string; by: string }, anchors: AnchorSource): Promise<string> {
  const carrier = await carrierNamed(db, command.by, userInfo().username);
  const person = await personByName(db, command.personName);
  const changed = await setPersonState(db, { personId: person.id, state: 'active' }, carrier, anchors);
  return `Person „${changed.name}“ ist wieder freigeschaltet.`;
}

export async function personPasskeyReset(db: AdminDb, command: { personName: string; by: string }, anchors: AnchorSource): Promise<string> {
  const carrier = await carrierNamed(db, command.by, userInfo().username);
  const person = await personByName(db, command.personName);
  return issued('Passkey zurückgesetzt', await resetPasskey(db, { personId: person.id }, carrier, anchors));
}
