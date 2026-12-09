import type { AnyRole, PersonState } from '../auth/keyrule';

export type PersonRecord = { id: string; name: string; role: AnyRole; state: PersonState };

// Who carries a change to persons or devices: a person of the console (the signed-in person on a page, the person
// named with --by on the command line), or nobody when the command line itself acts. verifiedAt: the time of the
// WebAuthn assertion that confirmed a critical action; null for the command line.
export type Carrier = { byId: string | null; by: string | null; byRole: AnyRole | null; osUser: string | null; verifiedAt: Date | null };

// The command line itself. The account of the operating system is what the system says, never an argument.
export const commandLine = (osUser: string): Carrier => ({ byId: null, by: null, byRole: null, osUser, verifiedAt: null });

// The signed-in person of a page, with the time of its last confirmation.
export function carrierOf(me: { personId: string; name: string; role: string; verifiedAt: Date | null }): Carrier {
  return { byId: me.personId, by: me.name, byRole: me.role as AnyRole, osUser: null, verifiedAt: me.verifiedAt };
}

// A person as the rules and the pages see them. Prisma knows role and state as text; the database allows only the values of the two types.
export function toRecord(row: { id: string; name: string; role: string; state: string }): PersonRecord {
  return { id: row.id, name: row.name, role: row.role as AnyRole, state: row.state as PersonState };
}

// The person an entry names: id, name and role. Never more: the chain cannot be deleted.
export const brief = (person: { id: string; name: string; role: string }) => ({ id: person.id, name: person.name, role: person.role });

// What every entry of a change to persons and devices names of who carried it. null, never undefined: the canonical
// form of a payload refuses undefined.
export const actorOf = (carrier: Carrier) => ({
  by: carrier.by,
  by_id: carrier.byId,
  by_role: carrier.byRole,
  os_user: carrier.osUser,
  verified_at: carrier.verifiedAt === null ? null : carrier.verifiedAt.toISOString(),
});
