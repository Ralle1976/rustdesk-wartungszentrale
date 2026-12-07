import type { ServerOverviewData } from '../../features/admin/serverStatus';

// What the newest anchor of the audit ledger secures, in the words of the page. An anchor on the empty chain (number
// 0) secures no entry: where entries came after it, none of them is secured outside the database, and the figure is
// not to read as "no entry yet".
export function describeLedgerAnchor(ledger: ServerOverviewData['ledger']): string {
  if (ledger.anchorSeq === null) return 'Noch nicht';
  // The space before the number does not break: the number belongs to the word before it, and stood alone on a
  // line where the figure was narrow.
  if (ledger.anchorSeq !== '0') return `Eintrag\u00a0#${ledger.anchorSeq}`;
  // The same words as the warning of the audit page: the anchor is set, on number 0, and secures no entry.
  return ledger.totalEntries > 0 ? 'Keiner – der Anker steht auf Nr.\u00a00' : 'Noch kein Eintrag';
}

// When the anchor was set, in the words of the page. An anchor on number 0 names its number: the line over it
// says that it secures no entry, and a bare "set at" with a time reads as the securing of the entries.
export function describeAnchorSetTime(ledger: ServerOverviewData['ledger']): string {
  return ledger.anchorSeq === '0' ? 'Anker #0 gesetzt am' : 'Anker gesetzt am';
}
