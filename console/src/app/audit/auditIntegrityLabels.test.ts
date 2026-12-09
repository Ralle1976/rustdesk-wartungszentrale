import { describe, expect, it } from 'vitest';
import { describeAnchor, describeBreak } from './auditIntegrityLabels';

describe('describeAnchor', () => {
  it('names an anchor that fits the chain without a break in its label', () => {
    // Number 0 is in order on an empty chain, where there is nothing to secure.
    expect(describeAnchor({ present: true, seq: '0', createdAt: null, status: 'ok' }, '0')).toMatchObject({ tone: 'ok', label: '✓ Anker #0' });
    expect(describeAnchor({ present: true, seq: '51', createdAt: null, status: 'ok' }, '51')).toMatchObject({
      tone: 'ok',
      label: '✓ Anker #51',
      meta: 'sichert bis Eintrag #51',
    });
  });

  it('gives no green mark to an anchor on number 0 beside entries: it secures none of them', () => {
    expect(describeAnchor({ present: true, seq: '0', createdAt: null, status: 'ok' }, '51')).toMatchObject({
      tone: 'warn',
      label: 'Anker #0',
      meta: 'sichert noch keinen Eintrag',
    });
  });

  it('names a missing anchor and a chain that ends before its anchor', () => {
    expect(describeAnchor({ present: false, seq: null, createdAt: null, status: 'missing' })).toMatchObject({ tone: 'warn', label: 'Kein Anker' });
    expect(describeAnchor({ present: true, seq: '12', createdAt: null, status: 'behind' })).toMatchObject({ tone: 'danger', label: '⚠ Anker #12' });
  });
});

describe('describeBreak', () => {
  it('names the entry and the kind of a break', () => {
    expect(describeBreak({ ok: false, checked: 12, brokenSeq: '12', reason: 'LINK' })).toBe(
      'Eintrag #12: Ein Eintrag verweist nicht auf seinen Vorgänger.',
    );
  });

  it('says nothing about a chain that is whole', () => {
    expect(describeBreak({ ok: true, checked: 12, brokenSeq: null, reason: null })).toBeNull();
  });
});
