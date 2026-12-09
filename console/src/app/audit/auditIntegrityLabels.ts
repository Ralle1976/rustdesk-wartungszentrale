import type { AuditIntegrityReport } from '../../features/audit/service';

const BREAK_REASONS: Record<string, string> = {
  GENESIS: 'Der erste Eintrag verweist nicht auf den Anfang der Kette.',
  GAP: 'Zwischen zwei Einträgen fehlt einer.',
  LINK: 'Ein Eintrag verweist nicht auf seinen Vorgänger.',
  HASH: 'Der Hash eines Eintrags passt nicht zu seinem Inhalt.',
  CANON: 'Die gespeicherten Details stehen in einer anderen Schreibweise als in ihrem Hash.',
};

// Where the chain is broken, in words. Null when it is not.
export function describeBreak(chain: AuditIntegrityReport['chain']): string | null {
  if (chain.ok || chain.brokenSeq === null) return null;
  return `Eintrag #${chain.brokenSeq}: ${chain.reason === null ? 'unbekannter Fehler' : (BREAK_REASONS[chain.reason] ?? chain.reason)}`;
}

// The anchor is a copy of one chain head kept outside the database (features/ledger/anchor.ts); without one, nothing
// is appended to a chain that has entries. `meta` is the short line under the value, `note` the whole sentence.
// `command` is a command to type where the note has one: it stands as one piece and never breaks between its
// words.
export type AnchorText = {
  tone: 'ok' | 'warn' | 'danger';
  label: string;
  meta: string;
  note: string;
  command?: string;
};

// `headSeq` is the number of the newest entry of the chain. It tells an anchor on number 0 apart: on an empty chain
// it is in order; beside entries it secures none of them, and then no green mark stands beside it.
export function describeAnchor(anchor: AuditIntegrityReport['anchor'], headSeq?: string): AnchorText {
  const seq = anchor.seq === null ? '' : ` #${anchor.seq}`;
  switch (anchor.status) {
    case 'ok':
      if (anchor.seq === '0' && headSeq !== undefined && headSeq !== '0') {
        return {
          tone: 'warn',
          label: 'Anker #0',
          meta: 'sichert noch keinen Eintrag',
          note:
            'Er steht auf Nr. 0 und sichert keinen Eintrag. Die Kette ist bisher nur in der Datenbank gesichert. Einen Anker, der die Einträge sichert, setzen Sie auf dem Server mit diesem Befehl:',
          command: 'npm run cli -- anchor create',
        };
      }
      return {
        tone: 'ok',
        label: `✓ Anker${seq}`,
        meta: anchor.seq === null ? 'stimmt mit der Kette' : `sichert bis Eintrag #${anchor.seq}`,
        note: 'Stimmt mit der Kette überein.',
      };
    case 'missing':
      return {
        tone: 'warn',
        label: 'Kein Anker',
        meta: 'noch nicht gesetzt',
        note: 'Noch keine Sicherung außerhalb der Datenbank. Solange Einträge vorhanden sind, kommt kein neuer hinzu.',
      };
    case 'behind':
      return {
        tone: 'danger',
        label: `⚠ Anker${seq}`,
        meta: 'Kette endet vor dem Anker',
        note: 'Die Kette endet vor dem Anker: Es fehlen Einträge.',
      };
    case 'diverged':
      return {
        tone: 'danger',
        label: `⚠ Anker${seq}`,
        meta: 'passt nicht zur Kette',
        note: 'Der Eintrag am Anker passt nicht zur Kette.',
      };
    default:
      return {
        tone: 'danger',
        label: '⚠ Anker nicht lesbar',
        meta: 'nicht lesbar',
        note: 'Die Anker-Datei ließ sich nicht prüfen.',
      };
  }
}
