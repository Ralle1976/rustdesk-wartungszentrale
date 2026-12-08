'use client';
import { useState } from 'react';
import { formatMinute } from '../../lib/pageTime';

type Props = {
  name: string;
  word: string;
  expiresAt: string;
  ledgerSeq: string;
  // Keys withdrawn by a reset; null when the word belongs to a new account.
  revoked: number | null;
  onClose: () => void;
};

// The word of an invitation or of a reset. The page shows it only here and only now, so copying is the main action.
export function SetupWord({ name, word, expiresAt, ledgerSeq, revoked, onClose }: Props) {
  const [copy, setCopy] = useState<'idle' | 'copied' | 'refused'>('idle');

  const copyToClipboard = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(word);
      setCopy('copied');
    } catch {
      // No clipboard in this browser or context: the word stays marked and is copied by hand.
      setCopy('refused');
    }
  };

  const copyLabel = copy === 'copied' ? 'Kopiert' : copy === 'refused' ? 'Kopieren nicht möglich – Wort markieren' : 'Wort kopieren';

  return (
    <section className="secret-box users-word" aria-live="polite">
      <div className="cell-primary">
        {revoked === null ? `Einmaliges Einrichtungswort für „${name}“` : `Neues Einrichtungswort für „${name}“`}
      </div>
      <code className="secret-word users-num">{word}</code>
      {/* The validity is the fact that expires: it reads at the size of the box, and what only names the entry
          in the ledger stays a note under it. */}
      <div className="cell-primary">Gültig bis {formatMinute(expiresAt)} (15 Minuten)</div>
      <div className="cell-sub">Protokoll-Eintrag #{ledgerSeq} · Das Wort wird nur jetzt angezeigt.</div>
      {revoked === 0 ? (
        <div className="cell-sub">Alle Sitzungen beendet.</div>
      ) : revoked !== null ? (
        <div className="cell-sub">
          {revoked} Passkey{revoked === 1 ? '' : 's'} entzogen, alle Sitzungen beendet.
        </div>
      ) : null}
      <div className="inline-actions">
        <button type="button" className="btn-primary" onClick={() => void copyToClipboard()} disabled={copy === 'refused'}>
          {copyLabel}
        </button>
        <button type="button" onClick={onClose}>
          Hinweis schließen
        </button>
      </div>
    </section>
  );
}
