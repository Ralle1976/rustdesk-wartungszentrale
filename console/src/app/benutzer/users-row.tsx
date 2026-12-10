'use client';
import type { AdminUserRow } from '../../features/admin/users';
import { RowConfirm } from '../../components/row-confirm';
import { formatMinute } from '../../lib/pageTime';
import { SsoCell } from './users-sso-cell';
import { ASSIGNABLE_ROLES, accountAction, assignableLabel, statePill, wordAction } from './users-labels';
import type { Message } from '../../components/message-line';

// The confirm question that is open: one row and one of its two actions at a time.
export type Confirming = { userId: string; action: 'account' | 'word' };

type Props = {
  user: AdminUserRow;
  isSelf: boolean;
  canEdit: boolean;
  isBusy: boolean;
  open: 'account' | 'word' | null;
  reload: () => Promise<void>;
  setListMessage: (message: Message | null) => void;
  handleRoleChange: (user: AdminUserRow, nextRole: string) => void;
  runAccountAction: (user: AdminUserRow) => void;
  runWordAction: (user: AdminUserRow) => void;
  setConfirming: (confirm: Confirming | null) => void;
  closeConfirm: (userId: string, action: 'account' | 'word') => void;
};

// One row of the users list: name, role, state, access, domain link and actions.
export function UsersRow({
  user, isSelf, canEdit, isBusy, open, reload, setListMessage, handleRoleChange, runAccountAction, runWordAction, setConfirming, closeConfirm,
}: Props) {
  const pill = statePill(user.state);
  const isOwner = user.role === 'owner';
  const activeSso = user.ssoLinks.filter((s) => s.revokedAt === null);
  const account = accountAction(user);
  const word = wordAction(user);
  const reasons = [account.reason, word.reason].filter(Boolean).join(' ');
  return (
    <tr role="row">
      <td role="cell">
        <div className="cell-primary">
          {user.name} {isSelf ? <span className="pill pill-info">Sie</span> : null}
        </div>
        <div className="cell-sub">
          Angelegt am <span className="users-num">{formatMinute(user.createdAt)}</span>
        </div>
        {activeSso[0]?.email ? <div className="cell-sub">{activeSso[0].email}</div> : null}
      </td>
      <td role="cell" data-label="Rolle">
        {canEdit ? (
          <select
            aria-label={`Rolle für ${user.name}`}
            value={user.role}
            disabled={isBusy}
            onChange={(e) => void handleRoleChange(user, e.target.value)}
          >
            {ASSIGNABLE_ROLES.map((role) => (
              <option key={role.value} value={role.value}>
                {role.label}
              </option>
            ))}
          </select>
        ) : (
          <span className="users-role">{assignableLabel(user.role)}</span>
        )}
      </td>
      <td role="cell" data-label="Status">
        <span className={pill.className}>{pill.label}</span>
      </td>
      <td role="cell" data-label="Zugang">
        <div className="cell-primary">
          {user.passkeyCount} Passkey{user.passkeyCount === 1 ? '' : 's'}
        </div>
        <div className="cell-sub">
          <span className="users-nowrap">
            {user.activeSessionCount} aktive Sitzung{user.activeSessionCount === 1 ? '' : 'en'}
          </span>
          {user.recoveryCodesLeft !== null ? (
            <div className="cell-sub">
              <span className="users-nowrap">{user.recoveryCodesLeft} Recovery-Codes</span>
            </div>
          ) : null}
        </div>
      </td>
      <td role="cell" data-label="Domänen-SSO">
        <SsoCell
          user={user}
          canEdit={canEdit}
          isSelf={isSelf}
          reload={reload}
          onMessage={setListMessage}
        />
      </td>
      <td role="cell" data-label="Aktionen">
        {canEdit ? (
          open ? (
            <RowConfirm
              label={open === 'account' ? account.label : word.label}
              question={open === 'account' ? account.question : word.question}
              busy={isBusy}
              onConfirm={() => void (open === 'account' ? runAccountAction(user) : runWordAction(user))}
              onCancel={() => closeConfirm(user.id, open)}
            />
          ) : (
            <>
              <div className="inline-actions">
                <button
                  id={`konto-aktion-${user.id}`}
                  type="button"
                  className="btn-sm"
                  disabled={isBusy || account.reason !== ''}
                  onClick={() =>
                    account.question
                      ? setConfirming({ userId: user.id, action: 'account' })
                      : void runAccountAction(user)
                  }
                >
                  {account.label}
                </button>
                <button
                  id={`einrichtungswort-aktion-${user.id}`}
                  type="button"
                  className="btn-sm"
                  disabled={isBusy || word.reason !== ''}
                  onClick={() =>
                    word.question ? setConfirming({ userId: user.id, action: 'word' }) : void runWordAction(user)
                  }
                >
                  {word.label}
                </button>
              </div>
              {reasons ? <div className="cell-sub">{reasons}</div> : null}
            </>
          )
        ) : (
          <span className="cell-sub">
            {isOwner ? (
              <>
                Geschützt <span className="users-nowrap">(Recovery-Codes)</span>
              </>
            ) : isSelf ? (
              'Aktuelle Sitzung'
            ) : (
              'Nur Lesen'
            )}
          </span>
        )}
      </td>
    </tr>
  );
}
