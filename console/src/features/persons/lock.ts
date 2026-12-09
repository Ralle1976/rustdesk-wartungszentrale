import type { Prisma } from '../../generated/prisma/client';

// The lock of one person, for every decision that changes a way into the account: a withdrawal or restoration of a
// domain link, the domain login that opens a session with it, the locking and unlocking of the person, the reset of
// the passkeys, and the passkey sign-in. All of them run in one transaction with this lock, so the sign-in either sees
// the decision or the decision sees the session the sign-in opened. The lock belongs to the database, not to this
// process, and lives until COMMIT; it is cluster-wide, so a second console node is covered as well.
//
// The key keeps the name `sso-link:` of the first release: an old node and a new node of a rolling deploy must take
// the same lock, or the window this function closes would be open for the duration of the rollout.
export async function lockPerson(tx: Prisma.TransactionClient, personId: string): Promise<void> {
  // A statement waits for the lock no longer than this. Without it a waiter would sit until statement_timeout, and
  // the console would answer much later than it could.
  await tx.$executeRawUnsafe("SET LOCAL lock_timeout = '5000ms'");
  // hashtext keeps the key one number; different persons can share a lock, which serializes them without changing
  // what either decides. The outer SELECT carries a type Prisma can read: the lock function itself returns void.
  await tx.$queryRaw`
    SELECT 1::int AS locked
    FROM (SELECT pg_advisory_xact_lock(hashtext(${`sso-link:${personId}`}))) AS person_lock`;
}
