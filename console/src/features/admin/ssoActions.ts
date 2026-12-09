import type { Context } from '../auth/context';
import { Refused } from '../auth/route';
import type { SignedIn } from '../auth/sessions';
import { appendLedger } from '../ledger/ledger';
import { actorOf, brief, carrierOf } from '../persons/entry';

// The domain link of a person, withdrawn and given back. The column revoked_at exists since the SSO migration; this
// module is its first writer. Until now the SSO callback could only refuse a revoked link in theory (reason
// sso_revoked) because nothing ever revoked one. The link stays as the record: nothing is deleted.

type SsoDb = Pick<Context, 'prisma' | 'pool' | 'anchors'>;

export type SsoLinkChange = { ledgerSeq: string; personId: string; linkId: string };
export type SsoLinkRevocation = SsoLinkChange & { sessionsEnded: number };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// The person and the link, which must belong to that person. A link of someone else is treated like an unknown one:
// the caller learns nothing about other persons' links.
async function readLink(ctx: SsoDb, args: { personId: string; linkId: string }) {
  if (!UUID_RE.test(args.personId)) throw new Refused('Ungültige Benutzer-Kennung.');
  if (!UUID_RE.test(args.linkId)) throw new Refused('Ungültige Verknüpfungs-Kennung.');
  const person = await ctx.prisma.person.findUnique({ where: { id: args.personId } });
  if (!person) throw new Refused('Dieser Benutzer wurde nicht gefunden.', 404);
  const link = await ctx.prisma.sso_identity.findFirst({ where: { id: args.linkId, person_id: person.id } });
  if (!link) throw new Refused('Diese Domänen-Verknüpfung gehört nicht zu diesem Benutzer.', 404);
  return { person, link };
}

// Withdrawing one person's link serializes with every other withdrawal of the same person: two admins who cut two
// last links at the same time would both pass the way-back check and leave the account without a way in. The advisory
// lock belongs to the database, not to this process, and lives until COMMIT. Restore needs no lock: it only lifts a
// withdrawal and cannot take a way in.
async function withPersonLock<T>(ctx: SsoDb, personId: string, run: () => Promise<T>): Promise<T> {
  const client = await ctx.pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`sso-link:${personId}`]);
    const result = await run();
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

// Withdraws one domain link: the link refuses every later login, and every open session of the person ends — the
// console cannot tell which of them was opened with this link, so it ends them all. Refused for the owner (their way
// back is the recovery code) and for the caller themselves (a second admin does that), and when the person would
// keep no way in at all: the same dead end the users page refuses when it activates an account
// (features/admin/userActions.ts, changeUserState).
export async function revokeSsoLink(
  ctx: SsoDb,
  me: SignedIn,
  args: { personId: string; linkId: string },
  now: Date = new Date(),
): Promise<SsoLinkRevocation> {
  const { person } = await readLink(ctx, args);
  if (person.role === 'owner') {
    throw new Refused(
      'Der Zugang des Eigentümers wird nicht über die Konsole entzogen: Er kommt über Wiederherstellungscodes zurück.',
      403,
    );
  }
  if (person.id === me.personId) {
    throw new Refused('Die eigene Domänen-Verknüpfung entzieht ein anderer Admin.', 403);
  }

  return withPersonLock(ctx, person.id, async () => {
    // Read again under the lock: the state the checks name must be the state the update changes.
    const link = await ctx.prisma.sso_identity.findFirst({ where: { id: args.linkId, person_id: person.id } });
    if (!link) throw new Refused('Diese Domänen-Verknüpfung gehört nicht zu diesem Benutzer.', 404);
    if (link.revoked_at !== null) {
      throw new Refused(`Die Verknüpfung mit „${link.provider}“ ist bereits entzogen.`);
    }

    const [keys, otherLinks, words] = await Promise.all([
      ctx.prisma.passkey.count({ where: { person_id: person.id, revoked_at: null } }),
      ctx.prisma.sso_identity.count({ where: { person_id: person.id, revoked_at: null, id: { not: link.id } } }),
      ctx.prisma.invitation.count({ where: { person_id: person.id, used_at: null, expires_at: { gt: now } } }),
    ]);
    if (keys === 0 && otherLinks === 0 && words === 0) {
      throw new Refused(
        `„${person.name}“ hätte danach keinen Weg mehr hinein: kein aktiver Passkey, keine andere aktive Domänen-Verknüpfung und kein offenes Einrichtungswort. Mit „Passkey zurücksetzen“ ein neues Wort ausgeben und einen Passkey anlegen, dann entziehen.`,
      );
    }

    const sessionsEnded = await ctx.prisma.console_session.count({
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

    const changed = await ctx.prisma.$transaction(async (tx) => {
      // Conditional: a link that someone else withdrew in the meantime is not withdrawn twice, and the second entry
      // stays as the record of the attempt.
      const revoked = await tx.sso_identity.updateMany({
        where: { id: link.id, revoked_at: null },
        data: { revoked_at: now },
      });
      if (revoked.count !== 1) return false;
      await tx.console_session.updateMany({
        where: { person_id: person.id, ended_at: null },
        data: { ended_at: now },
      });
      return true;
    });
    if (!changed) throw new Refused(`Die Verknüpfung mit „${link.provider}“ ist bereits entzogen.`);

    return { ledgerSeq: entry.seq.toString(), personId: person.id, linkId: link.id, sessionsEnded };
  });
}

// Lifts the withdrawal. Nothing opens: the link counts again, and the SSO callback decides by its own rules (group
// mapping, person state) whether a login succeeds. Refused for the caller themselves, so that nobody restores a way
// in that another admin cut.
export async function restoreSsoLink(
  ctx: SsoDb,
  me: SignedIn,
  args: { personId: string; linkId: string },
): Promise<SsoLinkChange> {
  const { person, link } = await readLink(ctx, args);
  if (link.revoked_at === null) {
    throw new Refused(`Die Verknüpfung mit „${link.provider}“ ist nicht entzogen.`);
  }
  if (person.id === me.personId) {
    throw new Refused('Die eigene Domänen-Verknüpfung stellt ein anderer Admin wieder her.', 403);
  }

  const entry = await appendLedger(
    ctx.pool,
    {
      kind: 'ADMIN',
      payload: {
        type: 'sso_link_restore',
        person: brief(person),
        link: { id: link.id, provider: link.provider, issuer: link.issuer },
        ...actorOf(carrierOf(me)),
      },
    },
    ctx.anchors,
  );

  await ctx.prisma.sso_identity.update({ where: { id: link.id }, data: { revoked_at: null } });

  return { ledgerSeq: entry.seq.toString(), personId: person.id, linkId: link.id };
}
