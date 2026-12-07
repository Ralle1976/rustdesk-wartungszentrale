import { userInfo } from 'node:os';
import type { AdminDb } from '../features/devices/admin';
import type { AnchorSource } from '../features/ledger/ledger';
import { addPerson, bootstrapOwner, carrierNamed, type Worded } from '../features/persons/admin';
import { commandLine } from '../features/persons/entry';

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
