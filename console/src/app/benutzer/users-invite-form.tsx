'use client';
import { useState, type FormEvent } from 'react';
import { postAdminAction } from '../../features/admin/clientAction';
import { ASSIGNABLE_ROLES, type InviteRole } from './users-labels';
import { messageLine, type Message } from '../../components/message-line';
import { SetupWord } from './users-setup-word';

type Props = {
  // Runs once the account exists, so the list above shows it.
  onCreated: () => Promise<void>;
};

// The word an invitation returns. It is shown once, under the form, until it is closed.
type IssuedWord = { name: string; word: string; expiresAt: string; ledgerSeq: string };

export function InviteForm({ onCreated }: Props) {
  const [name, setName] = useState('');
  // The hint under the form is for a field that was written in and emptied again. An untouched form has its
  // placeholder, and after an invitation the word stands there alone.
  const [touched, setTouched] = useState(false);
  const [role, setRole] = useState<InviteRole>('technician');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<Message | null>(null);
  const [word, setWord] = useState<IssuedWord | null>(null);

  const handleSubmit = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    if (!name.trim()) return;
    setMessage(null);
    setBusy(true);
    try {
      const res = await postAdminAction<{ ledgerSeq: string; person: { name: string }; word: string; expiresAt: string }>(
        '/api/admin/users',
        { action: 'invite', name: name.trim(), role },
      );
      setName('');
      setTouched(false);
      setWord({ name: res.person.name, word: res.word, expiresAt: res.expiresAt, ledgerSeq: res.ledgerSeq });
      await onCreated();
    } catch (err) {
      setMessage({ kind: 'error', text: err instanceof Error ? err.message : 'Einladung fehlgeschlagen.' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="panel" aria-label="Neuen Benutzer einladen">
      <div className="panel-header">
        <div>
          <h2>Benutzer einladen</h2>
          <p className="panel-desc">
            Legt ein neues Konto an und zeigt einmalig ein Einrichtungswort (15 Minuten gültig). Auditoren sehen alles und
            ändern nichts; „mit Export“ darf zusätzlich das Audit-Log exportieren. Die Rolle „Eigentümer“ wird niemals über
            Einladungen vergeben.
          </p>
        </div>
      </div>
      <form className="inline-form" onSubmit={(e) => void handleSubmit(e)}>
        <label htmlFor="invite-name">
          Anzeigename
          <input
            id="invite-name"
            type="text"
            maxLength={100}
            placeholder="z. B. Lena Weber"
            value={name}
            onChange={(e) => {
            setName(e.target.value);
            setTouched(true);
          }}
          />
        </label>
        <label htmlFor="invite-role">
          Rolle
          <select id="invite-role" value={role} onChange={(e) => setRole(e.target.value as InviteRole)}>
            {ASSIGNABLE_ROLES.map((entry) => (
              <option key={entry.value} value={entry.value}>
                {entry.label}
              </option>
            ))}
          </select>
        </label>
        <button type="submit" className="btn-primary" disabled={busy || name.trim() === ''}>
          + Einladung erstellen
        </button>
      </form>
      {touched && name.trim() === '' ? <p className="cell-sub">Noch kein Anzeigename eingegeben.</p> : null}
      {messageLine(message)}
      {word ? <SetupWord name={word.name} word={word.word} expiresAt={word.expiresAt} ledgerSeq={word.ledgerSeq} revoked={null} onClose={() => setWord(null)} /> : null}
    </section>
  );
}
