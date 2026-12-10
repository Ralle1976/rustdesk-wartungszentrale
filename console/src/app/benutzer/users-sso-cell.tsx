'use client';
import { useState } from 'react';
import { postAdminAction } from '../../features/admin/clientAction';
import type { AdminSsoLink } from '../../features/admin/ssoLinks';
import type { AdminUserRow } from '../../features/admin/users';
import { useFocusWhenReady } from '../../components/focus-when-ready';
import { RowConfirm } from '../../components/row-confirm';
import { formatMinute } from '../../lib/pageTime';
import type { Message } from '../../components/message-line';
import { ssoLinkAction } from './users-labels';

type Props = {
  user: AdminUserRow;
  // The row may be changed by this person: the owner, a colleague and read-only roles keep their links untouched.
  canEdit: boolean;
  isSelf: boolean;
  reload: () => Promise<void>;
  onMessage: (message: Message) => void;
};

// The domain links of one row: every link with its state, and the two actions that move it. The rules (who may cut,
// who may restore, what keeps a way in) live in users-labels.ts, so the page and the server read the same words.
// The action itself is here: withdrawing ends the sessions that are open with the link, giving it back opens nothing.
export function SsoCell({ user, canEdit, isSelf, reload, onMessage }: Props) {
  const [openId, setOpenId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const focusAction = useFocusWhenReady();
  const buttonId = (linkId: string): string => `sso-aktion-${linkId}`;

  const run = async (link: AdminSsoLink, kind: 'revoke' | 'restore'): Promise<void> => {
    setBusy(true);
    try {
      const res = await postAdminAction<{ ledgerSeq: string; sessionsEnded?: number }>('/api/admin/users', {
        action: kind === 'revoke' ? 'revoke_sso' : 'restore_sso',
        personId: user.id,
        linkId: link.id,
      });
      await reload();
      const ended = res.sessionsEnded ?? 0;
      onMessage({
        kind: 'notice',
        text:
          kind === 'revoke'
            ? `Domänen-Verknüpfung „${link.provider}“ von „${user.name}“ wurde entzogen. ${
                ended === 0 ? 'Keine Sitzung war offen.' : `${ended} Sitzung${ended === 1 ? '' : 'en'} beendet.`
              } (Protokoll-Eintrag #${res.ledgerSeq}).`
            : `Domänen-Verknüpfung „${link.provider}“ von „${user.name}“ wurde wiederhergestellt (Protokoll-Eintrag #${res.ledgerSeq}).`,
      });
    } catch (err) {
      onMessage({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Die Domänen-Verknüpfung konnte nicht geändert werden.',
      });
    } finally {
      setBusy(false);
    }
  };

  if (user.ssoLinks.length === 0) {
    // The column says what the way in is; "Nur Passkey" would be wrong for an invited person or after a reset.
    if (user.passkeyCount > 0) return <div className="cell-sub">Nur Passkey</div>;
    return (
      <div className="cell-sub">{user.openWordCount > 0 ? 'Nur Einrichtungswort' : 'Keine Domänen-Verknüpfung'}</div>
    );
  }

  return (
    <div className="sso-links">
      {user.ssoLinks.map((link) => {
        const action = ssoLinkAction(user, link, isSelf);
        const revoked = link.revokedAt !== null;
        const open = openId === link.id && action.question !== '';
        const reasonId = `sso-grund-${link.id}`;

        return (
          <div key={link.id} className="sso-link" data-state={revoked ? 'revoked' : 'active'}>
            <div className="cell-primary">
              {link.provider} {revoked ? <span className="pill pill-danger">entzogen</span> : null}
            </div>
            <div className="cell-sub">
              {link.mappedGroups.length > 0 ? `Gruppen: ${link.mappedGroups.join(', ')}` : revoked ? 'Verknüpfung' : 'Verknüpft'}
            </div>
            {revoked && link.revokedAt !== null ? (
              <div className="cell-sub">
                entzogen am <span className="users-num">{formatMinute(link.revokedAt)}</span>
              </div>
            ) : link.lastLoginAt ? (
              <div className="cell-sub">
                Login <span className="users-num">{formatMinute(link.lastLoginAt)}</span>
              </div>
            ) : null}
            {canEdit ? (
              open ? (
                <RowConfirm
                  label={action.label}
                  question={action.question}
                  busy={busy}
                  onConfirm={() => {
                    setOpenId(null);
                    focusAction(buttonId(link.id));
                    void run(link, action.kind);
                  }}
                  onCancel={() => {
                    setOpenId(null);
                    focusAction(buttonId(link.id));
                  }}
                />
              ) : (
                <div className="inline-actions">
                  <button
                    id={buttonId(link.id)}
                    type="button"
                    className="btn-sm"
                    aria-label={`Domänen-Verknüpfung „${link.provider}“${link.email ? ` (${link.email})` : ''} von „${user.name}“ ${action.label.toLowerCase()}`}
                    aria-describedby={action.reason !== '' ? reasonId : undefined}
                    disabled={busy || action.reason !== ''}
                    onClick={() => (action.question === '' ? void run(link, action.kind) : setOpenId(link.id))}
                  >
                    {action.label}
                  </button>
                  {action.reason !== '' ? (
                    <div className="cell-sub" id={reasonId}>
                      {action.reason}
                    </div>
                  ) : null}
                </div>
              )
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
