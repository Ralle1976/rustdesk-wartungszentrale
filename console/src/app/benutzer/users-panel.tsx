'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { postAdminAction } from '../../features/admin/clientAction';
import type { AdminUserRow, UsersDashboardData } from '../../features/admin/users';
import { useFocusWhenReady } from '../../components/focus-when-ready';
import { Icon } from '../../components/icons';
import { RowConfirm } from '../../components/row-confirm';
import { ScrollingTable } from '../../components/scrolling-table';
import { formatMinute } from '../../lib/pageTime';
import { InviteForm } from './users-invite-form';
import { messageLine, type Message } from './users-message';
import { SetupWord } from './users-setup-word';
import {
  ASSIGNABLE_ROLES,
  accountAction,
  assignableLabel,
  matchesSearch,
  statePill,
  wordAction,
} from './users-labels';

type Props = {
  initialData: UsersDashboardData;
  currentUserId: string;
  canManage: boolean;
};

// The word a reset of the key returns, with the number of keys it withdrew. Shown below the list until it is closed.
type ResetWord = { name: string; word: string; expiresAt: string; ledgerSeq: string; revoked: number };

// The confirm question that is open: one row and one of its two actions at a time.
type Confirming = { userId: string; action: 'account' | 'word' };

export function UsersPanel({ initialData, currentUserId, canManage }: Props) {
  const [data, setData] = useState<UsersDashboardData>(initialData);
  const [search, setSearch] = useState('');
  const [resetWord, setResetWord] = useState<ResetWord | null>(null);
  const [confirming, setConfirming] = useState<Confirming | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [listMessage, setListMessage] = useState<Message | null>(null);
  const wordBox = useRef<HTMLDivElement>(null);

  const filteredUsers = useMemo(() => data.users.filter((user) => matchesSearch(user, search)), [data.users, search]);

  // A word issued from a row appears below the list and is shown only now: bring it into view and to the keyboard.
  useEffect(() => {
    if (resetWord) {
      wordBox.current?.scrollIntoView({ block: 'nearest' });
      wordBox.current?.focus({ preventScroll: true });
    }
  }, [resetWord]);

  const reload = async (): Promise<void> => {
    const res = await fetch('/api/admin/users', { cache: 'no-store' });
    if (res.ok) setData((await res.json()) as UsersDashboardData);
  };

  // The button that asked the question leaves the page with it; the focus goes back to where the admin stood,
  // also once the action is done for which the button was disabled.
  const focusAction = useFocusWhenReady();
  const actionButtonId = (action: Confirming['action'], userId: string): string =>
    `${action === 'account' ? 'konto-aktion' : 'einrichtungswort-aktion'}-${userId}`;

  const closeConfirm = (userId: string, action: Confirming['action']): void => {
    setConfirming(null);
    focusAction(actionButtonId(action, userId));
  };

  const handleRoleChange = async (user: AdminUserRow, nextRole: string): Promise<void> => {
    if (nextRole === user.role) return;
    setListMessage(null);
    setBusyId(user.id);
    try {
      const res = await postAdminAction<{ ledgerSeq: string }>('/api/admin/users', {
        action: 'set_role',
        personId: user.id,
        role: nextRole,
      });
      await reload();
      setListMessage({ kind: 'notice', text: `Rolle von „${user.name}“ auf ${assignableLabel(nextRole)} geändert (Protokoll-Eintrag #${res.ledgerSeq}).` });
    } catch (err) {
      setListMessage({ kind: 'error', text: err instanceof Error ? err.message : 'Rollenwechsel fehlgeschlagen.' });
    } finally {
      setBusyId(null);
    }
  };

  const runAccountAction = async (user: AdminUserRow): Promise<void> => {
    const action = accountAction(user);
    setConfirming(null);
    focusAction(actionButtonId('account', user.id));
    setListMessage(null);
    setBusyId(user.id);
    try {
      const res = await postAdminAction<{ ledgerSeq: string }>('/api/admin/users', {
        action: 'set_state',
        personId: user.id,
        state: action.kind === 'activate' ? 'active' : 'disabled',
      });
      await reload();
      setListMessage({
        kind: 'notice',
        text:
          action.kind === 'withdraw'
            ? `Einladung von „${user.name}“ wurde zurückgezogen. Das Konto ist jetzt gesperrt (Protokoll-Eintrag #${res.ledgerSeq}).`
            : action.kind === 'activate'
              ? `Konto „${user.name}“ wurde aktiviert (Protokoll-Eintrag #${res.ledgerSeq}).`
              : `Konto „${user.name}“ wurde gesperrt. Alle Sitzungen sind beendet (Protokoll-Eintrag #${res.ledgerSeq}).`,
      });
    } catch (err) {
      setListMessage({ kind: 'error', text: err instanceof Error ? err.message : 'Der Zustand des Kontos konnte nicht geändert werden.' });
    } finally {
      setBusyId(null);
    }
  };

  const runWordAction = async (user: AdminUserRow): Promise<void> => {
    setConfirming(null);
    setListMessage(null);
    setBusyId(user.id);
    try {
      const res = await postAdminAction<{ ledgerSeq: string; word: string; expiresAt: string; revoked: number }>(
        '/api/admin/users',
        { action: 'reset_passkey', personId: user.id },
      );
      setResetWord({ name: user.name, word: res.word, expiresAt: res.expiresAt, ledgerSeq: res.ledgerSeq, revoked: res.revoked });
      await reload();
    } catch (err) {
      setListMessage({ kind: 'error', text: err instanceof Error ? err.message : 'Einrichtungswort konnte nicht erstellt werden.' });
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="users-page">
      <div className="page-header">
        <h1>Benutzer &amp; Rollen</h1>
        <div className="page-actions">
          <button type="button" onClick={() => void reload()}>
            <Icon name="refresh" /> Aktualisieren
          </button>
        </div>
        <p className="page-subtitle">
          Wer was darf: Rollen, Zustand der Konten, Passkeys und die Verknüpfung mit dem Domänenkonto.
        </p>
      </div>

      <section className="kpi-grid" aria-label="Benutzer-Kennzahlen">
        <div className="kpi-card" data-tone="accent">
          <span className="kpi-label">Konten gesamt</span>
          <span className="kpi-value">{data.summary.total}</span>
        </div>
        <div className="kpi-card" data-tone={data.summary.active > 0 ? 'ok' : undefined}>
          <span className="kpi-label">Aktiv</span>
          <span className="kpi-value">{data.summary.active}</span>
        </div>
        <div className="kpi-card" data-tone={data.summary.invited > 0 ? 'warn' : undefined}>
          <span className="kpi-label">Eingeladen</span>
          <span className="kpi-value">{data.summary.invited}</span>
        </div>
        <div className="kpi-card">
          <span className="kpi-label">Mit Domäne verknüpft</span>
          <span className="kpi-value">{data.summary.ssoLinked}</span>
        </div>
        <div className="kpi-card" data-tone={data.summary.disabled > 0 ? 'danger' : undefined}>
          <span className="kpi-label">Gesperrt</span>
          <span className="kpi-value">{data.summary.disabled}</span>
        </div>
      </section>

      {!canManage ? (
        <p className="hinweis">
          Schreibgeschützte Ansicht: Ihre Rolle darf Benutzer, Rollen und Passkeys einsehen, aber nicht verändern.
        </p>
      ) : null}

      {/* The way in stands first: inviting is the action of the page, and it stood behind the whole list. */}
      {canManage ? <InviteForm onCreated={reload} /> : null}

      <section className="panel users-table" aria-label="Benutzerliste">
        <div className="panel-header">
          <div>
            <h2>
              Registrierte Konten ({filteredUsers.length}
              {filteredUsers.length !== data.users.length ? ` von ${data.users.length}` : ''})
            </h2>
            {canManage ? (
              <p className="panel-desc">
                Rolle ändern, Konto sperren oder Passkey zurücksetzen verlangt eine Passkey-Bestätigung, die keine fünf
                Minuten alt ist.
              </p>
            ) : null}
          </div>
        </div>

        <div className="filter-bar">
          <label>
            Suche
            <input
              type="search"
              placeholder="Name, Rolle oder E-Mail…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </label>
        </div>

        <ScrollingTable className="users-rows">
          <table role="table">
            <thead>
              <tr>
                <th scope="col">Benutzer</th>
                <th scope="col">Rolle</th>
                <th scope="col">Status</th>
                <th scope="col">Passkeys &amp; Sitzungen</th>
                <th scope="col">Domänen-SSO</th>
                <th scope="col">Aktionen</th>
              </tr>
            </thead>
            <tbody role="rowgroup">
              {filteredUsers.length === 0 ? (
                <tr role="row">
                  <td role="cell" colSpan={6} className="empty-state">
                    Kein Konto passt zur Suche.
                  </td>
                </tr>
              ) : (
                filteredUsers.map((user) => {
                  const pill = statePill(user.state);
                  const isOwner = user.role === 'owner';
                  const isSelf = user.id === currentUserId;
                  const isBusy = busyId === user.id;
                  const canEdit = canManage && !isOwner && !isSelf;
                  const activeSso = user.ssoLinks.filter((s) => s.revokedAt === null);
                  const account = accountAction(user);
                  const word = wordAction(user);
                  const reasons = [account.reason, word.reason].filter(Boolean).join(' ');
                  // The confirm question open in this row, if any.
                  const open = confirming?.userId === user.id ? confirming.action : null;

                  return (
                    <tr key={user.id} role="row">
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
                        {activeSso.length > 0 ? (
                          <>
                            <div className="cell-primary">{activeSso[0].provider}</div>
                            <div className="cell-sub">
                              {activeSso[0].mappedGroups.length > 0
                                ? `Gruppen: ${activeSso[0].mappedGroups.join(', ')}`
                                : 'Verknüpft'}
                              {activeSso[0].lastLoginAt ? (
                                <div className="cell-sub">
                                  Login <span className="users-num">{formatMinute(activeSso[0].lastLoginAt)}</span>
                                </div>
                              ) : null}
                            </div>
                          </>
                        ) : (
                          <div className="cell-sub">Nur Passkey</div>
                        )}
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
                })
              )}
            </tbody>
          </table>
        </ScrollingTable>
        {messageLine(listMessage)}
      </section>

      {resetWord ? (
        <div ref={wordBox} tabIndex={-1} role="group" aria-label="Neues Einrichtungswort">
          <SetupWord
            name={resetWord.name}
            word={resetWord.word}
            expiresAt={resetWord.expiresAt}
            ledgerSeq={resetWord.ledgerSeq}
            revoked={resetWord.revoked}
            onClose={() => setResetWord(null)}
          />
        </div>
      ) : null}
    </div>
  );
}
