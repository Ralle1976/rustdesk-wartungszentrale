import { describe, expect, it } from 'vitest';
import type { ServerOverviewData } from '../../features/admin/serverStatus';
import { describeAnchorSetTime, describeLedgerAnchor } from './ledgerText';

const ledger = (anchorSeq: string | null, totalEntries: number): ServerOverviewData['ledger'] => ({
  headSeq: '12',
  headHash: 'abc',
  totalEntries,
  anchorSeq,
  anchorCreatedAt: null,
});

describe('describeLedgerAnchor', () => {
  it('names the entry a real anchor secures', () => {
    expect(describeLedgerAnchor(ledger('12', 12))).toBe('Eintrag\u00a0#12');
  });

  it('says that nothing is anchored as long as there is no anchor', () => {
    expect(describeLedgerAnchor(ledger(null, 12))).toBe('Noch nicht');
  });

  it('does not call twelve entries "no entry yet" when the anchor stands before the first of them', () => {
    expect(describeLedgerAnchor(ledger('0', 12))).toBe('Keiner – der Anker steht auf Nr.\u00a00');
  });

  it('keeps "no entry yet" for an empty log', () => {
    expect(describeLedgerAnchor(ledger('0', 0))).toBe('Noch kein Eintrag');
  });
});

describe('describeAnchorSetTime', () => {
  it('names number 0: the anchor is set and secures no entry', () => {
    expect(describeAnchorSetTime(ledger('0', 12))).toBe('Anker #0 gesetzt am');
  });

  it('names no number where the anchor secures an entry', () => {
    expect(describeAnchorSetTime(ledger('12', 12))).toBe('Anker gesetzt am');
  });
});
