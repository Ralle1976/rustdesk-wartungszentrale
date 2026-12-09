import type { Context } from '../auth/context';
import { appendLedger } from '../ledger/ledger';

// A refused domain login as the chain records it. The person is named when the link names it; the token's subject
// stays the only identifier of a subject that belongs to nobody of this console.
export type SsoDenialReason = 'no_matching_group' | 'sso_revoked' | 'person_disabled';

export async function recordSsoDenial(
  ctx: Pick<Context, 'pool' | 'anchors'>,
  args: {
    reason: SsoDenialReason;
    provider: string;
    issuer: string;
    subject: string;
    person?: { id: string; name: string; role: string };
  },
): Promise<void> {
  await appendLedger(
    ctx.pool,
    {
      kind: 'ADMIN',
      payload: {
        type: 'sso_login_denied',
        reason: args.reason,
        provider: args.provider,
        issuer: args.issuer,
        subject: args.subject,
        ...(args.person ? { person: args.person } : {}),
        by: null,
        by_id: null,
        by_role: null,
        os_user: null,
        verified_at: null,
      },
    },
    ctx.anchors,
  );
}
