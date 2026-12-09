import { Refused } from '../auth/route';
import type { SignedIn } from '../auth/sessions';
import { appendLedger } from '../ledger/ledger';
import { actorOf, brief, carrierOf } from '../persons/entry';
import { lockPerson } from '../persons/lock';
import { readSsoLink, type SsoDb } from './ssoLinkLookup';

// The domain link of a person, withdrawn and given back. The column revoked_at exists since the SSO migration; this
// module is its first writer. Until now the SSO callback could only refuse a revoked link in theory (reason
// sso_revoked) because nothing ever revoked one. The link stays as the record: nothing is deleted.

export type SsoLinkChange = { ledgerSeq: string; personId: string; linkId: string };
export type SsoLinkRevocation = SsoLinkChange & { sessionsEnded: number };

// Withdraws one domain link: the link refuses every later login, and every open session of the person ends — the
// console cannot tell which of them was opened with this link, so it ends them all. Refused for the owner (their way
// back is the recovery code) and for the caller themselves (a second admin does that), and when the person would
// keep no way in at all: the same dead end the users page refuses when it activates an account
// (features/admin/userActions.ts, changeUserState).
//
// The withdrawal and the restoration are serialized with every other decision about the ways into that account:
// another withdrawal (two admins who cut two last links at the same time would both pass the way-back check), a
// restoration, and the domain login itself (persons/lock.ts).
export async function revokeSsoLink(
  ctx: SsoDb,
  me: SignedIn,
  args: { personId: string; linkId: string },
  now: Date = new Date(),
): Promise<SsoLinkRevocation> {
  const { person } = await readSsoLink(ctx, args);
  if (person.role === 'owner') {
    throw new Refused(
      'Der Zugang des Eigentümers wird nicht über die Konsole entzogen: Er kommt über Wiederherstellungscodes zurück.',
      403,
    );
  }
  if (person.id === me.personId) {
    throw new Refused('Die eigene Domänen-Verknüpfung entzieht ein anderer Admin.', 403);
  }

  return ctx.prisma.$transaction(
    async (tx) => {
      await lockPerson(tx, person.id);
      // Read again under the lock: the state the checks name must be the state the update changes.
      const link = await tx.sso_identity.findFirst({ where: { id: args.linkId, person_id: person.id } });
      if (!link) throw new Refused('Diese Domänen-Verknüpfung gehört nicht zu diesem Benutzer.', 404);
      if (link.revoked_at !== null) {
        throw new Refused(`Die Verknüpfung mit „${link.provider}“ ist bereits entzogen.`);
      }

      const keys = await tx.passkey.count({ where: { person_id: person.id, revoked_at: null } });
      const otherLinks = await tx.sso_identity.count({
        where: { person_id: person.id, revoked_at: null, id: { not: link.id } },
      });
      const words = await tx.invitation.count({
        where: { person_id: person.id, used_at: null, expires_at: { gt: now } },
      });
      if (keys === 0 && otherLinks === 0 && words === 0) {
        throw new Refused(
          `„${person.name}“ hätte danach keinen Weg mehr hinein: kein aktiver Passkey, keine andere aktive Domänen-Verknüpfung und kein offenes Einrichtungswort. Mit „Passkey zurücksetzen“ ein neues Wort ausgeben und einen Passkey anlegen, dann entziehen.`,
        );
      }

      const sessionsEnded = await tx.console_session.count({
        where: { person_id: person.id, ended_at: null },
      });
      const entry = await appendLedger(
        ctx.pool,
        {
          kind: 'ADMIN',
          payload: {
            type: 'sso_link_revoke',
            person: brief(person),
            link: { id: link.id, provider: link.provider, issuer: link.issuer },
            sessions_ended: sessionsEnded,
            ...actorOf(carrierOf(me)),
          },
        },
        ctx.anchors,
      );

      // Conditional: a link that a writer outside the console changed in the meantime is not withdrawn twice; the
      // entry above stays as the record of the attempt.
      const revoked = await tx.sso_identity.updateMany({
        where: { id: link.id, revoked_at: null },
        data: { revoked_at: now },
      });
      if (revoked.count !== 1) throw new Refused(`Die Verknüpfung mit „${link.provider}“ ist bereits entzogen.`);
      await tx.console_session.updateMany({
        where: { person_id: person.id, ended_at: null },
        data: { ended_at: now },
      });

      return { ledgerSeq: entry.seq.toString(), personId: person.id, linkId: link.id, sessionsEnded };
    },
    // Waiting for the person lock (at most 5 s, lock_timeout) and the ledger append need more than the default.
    { timeout: 10_000 },
  );
}

// Lifts the withdrawal. Nothing opens: the link counts again, and the SSO callback decides by its own rules (group
// mapping, person state) whether a login succeeds. Refused for the caller themselves, so that nobody restores a way
// in that another admin cut.
export async function restoreSsoLink(
  ctx: SsoDb,
  me: SignedIn,
  args: { personId: string; linkId: string },
): Promise<SsoLinkChange> {
  const { person, link } = await readSsoLink(ctx, args);
  if (link.revoked_at === null) {
    throw new Refused(`Die Verknüpfung mit „${link.provider}“ ist nicht entzogen.`);
  }
  if (person.id === me.personId) {
    throw new Refused('Die eigene Domänen-Verknüpfung stellt ein anderer Admin wieder her.', 403);
  }

  return ctx.prisma.$transaction(
    async (tx) => {
      await lockPerson(tx, person.id);
      // Read again under the lock, and lift only the state that was read: a withdrawal that runs in between — or a
      // writer outside the console — is not undone silently.
      const current = await tx.sso_identity.findFirst({ where: { id: link.id, person_id: person.id } });
      if (!current) throw new Refused('Diese Domänen-Verknüpfung gehört nicht zu diesem Benutzer.', 404);
      if (current.revoked_at === null) {
        throw new Refused(`Die Verknüpfung mit „${current.provider}“ ist nicht entzogen.`);
      }

      const entry = await appendLedger(
        ctx.pool,
        {
          kind: 'ADMIN',
          payload: {
            type: 'sso_link_restore',
            person: brief(person),
            link: { id: current.id, provider: current.provider, issuer: current.issuer },
            ...actorOf(carrierOf(me)),
          },
        },
        ctx.anchors,
      );

      const lifted = await tx.sso_identity.updateMany({
        where: { id: current.id, revoked_at: current.revoked_at },
        data: { revoked_at: null },
      });
      if (lifted.count !== 1) {
        throw new Refused('Die Verknüpfung wurde inzwischen geändert. Bitte die Liste neu laden.');
      }

      return { ledgerSeq: entry.seq.toString(), personId: person.id, linkId: current.id };
    },
    // Waiting for the person lock (at most 5 s, lock_timeout) and the ledger append need more than the default.
    { timeout: 10_000 },
  );
}
