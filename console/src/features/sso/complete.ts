import type { Context } from '../auth/context';
import { clearSsoFlowCookie, openSession, sessionCookie } from '../auth/sessions';
import { appendLedger } from '../ledger/ledger';
import { lockPerson } from '../persons/lock';
import { recordSsoDenial } from './denial';
import { redirectWithError } from './errors';

// Same-origin landing document: initiates a fresh same-site navigation so the SameSite=Strict session cookie
// travels reliably to /geraete even when the browser arrived from a cross-site IdP redirect, with zero inline scripts or styles.
function completionHtml(): string {
  return [
    '<!DOCTYPE html>',
    '<html lang="de">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta http-equiv="refresh" content="0;url=/geraete">',
    '<title>Anmeldung abgeschlossen – Wartungszentrale</title>',
    '</head>',
    '<body>',
    '<p>Domänen-Anmeldung erfolgreich. <a href="/geraete">Weiter zu den Geräten</a></p>',
    '</body>',
    '</html>',
  ].join('');
}

export function completionResponse(token: string): Response {
  const headers = new Headers({
    'content-type': 'text/html; charset=utf-8',
    'cache-control': 'no-store',
  });
  headers.append('set-cookie', clearSsoFlowCookie());
  headers.append('set-cookie', sessionCookie(token));
  return new Response(completionHtml(), { status: 200, headers });
}

export type ExistingLinkSignIn = {
  personId: string;
  linkId: string;
  issuer: string;
  subject: string;
  provider: string;
  email: string | null;
  groupsJson: string;
  matchedGroups: readonly string[];
  mappedRole: string;
  stepUpPasskey: boolean;
  userAgent: string | null;
  now: Date;
};

// A person who is already linked. The person lock serializes this decision with a withdrawal of the same person: a
// withdrawal that commits first turns the login away, one that commits afterwards ends the session this login opens.
// Link and person are read again under the lock, because the first read happened before it and may be stale.
//
// The lock lives in the transaction of the session insert (persons/lock.ts): the session is visible before the lock
// ends, and the login needs no second connection of the pool while it holds the lock.
export async function signInExistingLink(ctx: Context, args: ExistingLinkSignIn): Promise<Response> {
  return ctx.prisma.$transaction(
    async (tx) => {
      await lockPerson(tx, args.personId);
      const link = await tx.sso_identity.findUnique({
        where: { id: args.linkId },
        include: { person: true },
      });
      // A link is never deleted (specification, section 6); if the row is gone, the account is no way in either.
      if (!link) return redirectWithError(ctx.console.origin, 'account_disabled');

      if (link.revoked_at !== null || link.person.state === 'disabled') {
        await recordSsoDenial(ctx, {
          reason: link.revoked_at !== null ? 'sso_revoked' : 'person_disabled',
          provider: args.provider,
          issuer: args.issuer,
          subject: args.subject,
          person: { id: link.person.id, name: link.person.name, role: link.person.role },
        });
        return redirectWithError(ctx.console.origin, 'account_disabled');
      }

      // Never overwrite or escalate an owner role via SSO.
      const role = link.person.role === 'owner' ? 'owner' : args.mappedRole;

      await tx.sso_identity.update({
        where: { id: link.id },
        data: {
          email: args.email,
          mapped_groups: args.groupsJson,
          last_login_at: args.now,
          provider: args.provider,
        },
      });
      if (link.person.role !== role) {
        await tx.person.update({ where: { id: link.person.id }, data: { role } });
      }
      // An invited person is woken by the login; a person locked while this callback ran is not. The conditional
      // update leaves a state that changed in between alone — the account stays locked and the session it opens is
      // worthless (signedIn refuses a person that is not active).
      if (link.person.state === 'invited') {
        await tx.person.updateMany({ where: { id: link.person.id, state: 'invited' }, data: { state: 'active' } });
      }

      await appendLedger(
        ctx.pool,
        {
          kind: 'ADMIN',
          payload: {
            type: 'sso_login',
            provider: args.provider,
            issuer: args.issuer,
            person: { id: link.person.id, name: link.person.name, role },
            matched_groups: args.matchedGroups,
            step_up_passkey: args.stepUpPasskey,
            by: link.person.name,
            by_id: link.person.id,
            by_role: role,
            os_user: null,
            verified_at: args.stepUpPasskey ? null : args.now.toISOString(),
          },
        },
        ctx.anchors,
      );

      const session = await openSession({ prisma: tx }, link.person.id, args.userAgent, args.now, !args.stepUpPasskey);
      return completionResponse(session.token);
    },
    // The transaction waits for the person lock at most 5 s (lock_timeout) and needs a little more than that for the
    // ledger append; the default of 5 s is too tight for that case.
    { timeout: 10_000 },
  );
}
