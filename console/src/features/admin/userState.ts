import type { Context } from '../auth/context';
import { Refused } from '../auth/route';
import { WORD_MS, hashSecret, newWord } from '../auth/secrets';
import type { SignedIn } from '../auth/sessions';
import { appendLedger } from '../ledger/ledger';
import { actorOf, brief, carrierOf } from '../persons/entry';
import { lockPerson } from '../persons/lock';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// The state of a person and their keys: locking, unlocking, and the reset of the passkeys. All three are decisions
// about the ways into the account, so all three take the lock of the person (persons/lock.ts) — a sign-in that waits
// for the same lock cannot open a session that these decisions no longer see, and a decision that commits first turns
// the sign-in away.

export async function changeUserState(
  ctx: Pick<Context, 'prisma' | 'pool' | 'anchors'>,
  me: SignedIn,
  args: { personId: string; state: 'active' | 'disabled' },
  now: Date = new Date(),
): Promise<{ ledgerSeq: string; personId: string; state: 'active' | 'disabled' }> {
  if (!UUID_RE.test(args.personId)) throw new Refused('Ungültige Benutzer-Kennung.');
  if (args.state !== 'active' && args.state !== 'disabled') {
    throw new Refused('Zustand muss "active" oder "disabled" sein.');
  }

  const person = await ctx.prisma.person.findUnique({ where: { id: args.personId } });
  if (!person) throw new Refused('Dieser Benutzer wurde nicht gefunden.', 404);

  return ctx.prisma.$transaction(
    async (tx) => {
      await lockPerson(tx, person.id);
      // Read again under the lock: the state the checks name must be the state the update is conditional on.
      const current = await tx.person.findUnique({ where: { id: person.id } });
      if (!current) throw new Refused('Dieser Benutzer wurde nicht gefunden.', 404);
      if (current.role === 'owner' && args.state === 'disabled') {
        throw new Refused('Der Eigentümer kann nicht gesperrt werden.', 403);
      }
      if (current.id === me.personId && args.state === 'disabled') {
        throw new Refused('Das eigene Konto kann nicht gesperrt werden.', 403);
      }
      if (current.state === args.state) {
        throw new Refused(`„${current.name}“ ist bereits ${args.state === 'active' ? 'aktiv' : 'gesperrt'}.`);
      }

      if (args.state === 'active') {
        const [keyCount, ssoCount, wordCount] = await Promise.all([
          tx.passkey.count({ where: { person_id: current.id, revoked_at: null } }),
          tx.sso_identity.count({ where: { person_id: current.id, revoked_at: null } }),
          // A word that is still open on a locked person was issued after the lock, on purpose: the lock lets the open
          // words expire. It is the way back that the refusal of a person without key and link names.
          tx.invitation.count({ where: { person_id: current.id, used_at: null, expires_at: { gt: now } } }),
        ]);
        if (keyCount === 0 && ssoCount === 0 && !(current.state === 'disabled' && wordCount > 0)) {
          throw new Refused(
            `„${current.name}“ besitzt weder einen aktiven Passkey noch eine aktive SSO-Verknüpfung und hat kein offenes Einrichtungswort. Mit „Passkey zurücksetzen“ ein neues Wort ausgeben und dann freischalten.`,
          );
        }
      }

      // The number the chain reports is read under the lock: a sign-in that wins the lock first opened its session,
      // and this count names it; one that loses was turned away and stays out of the count.
      const sessionsEnded =
        args.state === 'disabled' ? await tx.console_session.count({ where: { person_id: current.id, ended_at: null } }) : 0;
      const carrier = carrierOf(me);
      const entry = await appendLedger(
        ctx.pool,
        {
          kind: 'ADMIN',
          payload: {
            type: args.state === 'active' ? 'person_enable' : 'person_disable',
            person: brief(current),
            ...(args.state === 'disabled' ? { sessions_ended: sessionsEnded } : {}),
            ...actorOf(carrier),
          },
        },
        ctx.anchors,
      );

      // Conditional: a writer outside the console that changed the state in between is not overwritten; the entry
      // above stays as the record of the attempt.
      const changed = await tx.person.updateMany({
        where: { id: current.id, state: current.state },
        data: { state: args.state },
      });
      if (changed.count !== 1) {
        throw new Refused(`„${current.name}“ ist inzwischen bearbeitet worden. Bitte die Liste neu laden.`);
      }
      if (args.state === 'disabled') {
        await tx.invitation.updateMany({ where: { person_id: current.id, used_at: null }, data: { expires_at: now } });
        await tx.console_session.updateMany({ where: { person_id: current.id, ended_at: null }, data: { ended_at: now } });
      }

      return { ledgerSeq: entry.seq.toString(), personId: current.id, state: args.state };
    },
    // Waiting for the person lock (at most 5 s, lock_timeout) and the ledger append need more than the default.
    { timeout: 10_000 },
  );
}

// Revokes every active passkey, hands out a new setup word, and ends every open session — all under the person lock.
// A passkey sign-in that is still travelling when this commits meets the same lock: it reads its key as revoked and
// answers like a wrong signature. An older setup word that is still open falls with the keys, so a setup can not
// register a new key for a person whose passkeys were just withdrawn.
export async function resetUserPasskeys(
  ctx: Pick<Context, 'prisma' | 'pool' | 'anchors'>,
  me: SignedIn,
  args: { personId: string },
  now: Date = new Date(),
): Promise<{ ledgerSeq: string; personId: string; word: string; expiresAt: string; revoked: number }> {
  if (!UUID_RE.test(args.personId)) throw new Refused('Ungültige Benutzer-Kennung.');
  const person = await ctx.prisma.person.findUnique({ where: { id: args.personId } });
  if (!person) throw new Refused('Dieser Benutzer wurde nicht gefunden.', 404);
  if (person.role === 'owner') {
    throw new Refused('Passkeys des Eigentümers werden ausschließlich über Wiederherstellungscodes ersetzt.', 403);
  }

  const word = newWord();
  const expiresAt = new Date(now.getTime() + WORD_MS);
  const carrier = carrierOf(me);

  return ctx.prisma.$transaction(
    async (tx) => {
      await lockPerson(tx, person.id);
      const revoked = await tx.passkey.count({ where: { person_id: person.id, revoked_at: null } });
      const entry = await appendLedger(
        ctx.pool,
        {
          kind: 'ADMIN',
          payload: {
            type: 'passkey_reset',
            person: brief(person),
            revoked,
            ...actorOf(carrier),
          },
        },
        ctx.anchors,
      );

      await tx.passkey.updateMany({ where: { person_id: person.id, revoked_at: null }, data: { revoked_at: now } });
      // An open setup word is a way in, and the reset withdraws it with the keys. `used_at` and not `expires_at`: a
      // setup that read its word before this reset carries its own `now`, and a word that expires at this time could
      // still look valid to it. The word the reset hands out comes after, so it stays open.
      await tx.invitation.updateMany({ where: { person_id: person.id, used_at: null }, data: { used_at: now } });
      await tx.invitation.create({
        data: { kind: 'invite', person_id: person.id, word_hash: hashSecret(word), created_at: now, expires_at: expiresAt },
      });
      await tx.console_session.updateMany({ where: { person_id: person.id, ended_at: null }, data: { ended_at: now } });

      return { ledgerSeq: entry.seq.toString(), personId: person.id, word, expiresAt: expiresAt.toISOString(), revoked };
    },
    // Waiting for the person lock (at most 5 s, lock_timeout) and the ledger append need more than the default.
    { timeout: 10_000 },
  );
}
