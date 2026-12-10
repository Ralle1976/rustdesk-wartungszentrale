import { describe, expect, it } from 'vitest';
import { LedgerDamagedError } from '../ledger/ledger';
import { groundCodeOf, groundSentence, prepareBatchIds, summarizeBatch } from './deviceBatch';

// The preparation and the numbers of the Sammel-Freigabe (wave 6, §3.1.2/3.1.3/3.1.8): without the database,
// word for word the contract of the answer.
describe('prepareBatchIds', () => {
  const UUID = '11111111-1111-4111-8111-111111111111';

  it('lowercasesAndDeduplicatesAtTheFirstNaming', () => {
    const { size, slots } = prepareBatchIds([UUID, UUID.toUpperCase(), '  ', null, 7]);
    expect(size).toBe(4);
    expect(slots).toEqual([
      { kind: 'device', id: UUID },
      { kind: 'invalid', value: '  ' },
      { kind: 'invalid', value: null },
      { kind: 'invalid', value: 7 },
    ]);
  });

  it('keepsTheOrderOfTheRequestWithInvalidsAtTheirPlace', () => {
    const { slots } = prepareBatchIds(['nope', '11111111-1111-4111-8111-111111111112', '11111111-1111-4111-8111-111111111111']);
    expect(slots.map((slot) => slot.kind)).toEqual(['invalid', 'device', 'device']);
  });
});

describe('summarizeBatch', () => {
  const result = (status: string, extra: Record<string, unknown> = {}) => ({ status, ...extra });

  it('countsTheColumnsOfTheContract', () => {
    const results = [
      result('assigned'),
      result('refused'),
      result('not_found'),
      result('invalid'),
      result('conflict'),
      result('ledger_failed'),
      result('update_failed'),
      result('not_attempted'),
    ] as never[];
    expect(summarizeBatch(10, results)).toEqual({
      requested: 10, unique: 8, assigned: 1, refused: 3, conflict: 1, ledgerFailed: 1, updateFailed: 1, notAttempted: 1,
    });
  });

  it('addsTheTwoUnconfirmableOutcomesIntoTheLedgerColumn', () => {
    // update_failed and ledger_failed are separate columns, not_attempted closes the rest.
    const results = [result('update_failed'), result('ledger_failed')] as never[];
    expect(summarizeBatch(2, results).updateFailed).toBe(1);
    expect(summarizeBatch(2, results).ledgerFailed).toBe(1);
  });
});

describe('groundCodeOf', () => {
  it('namesTheBusyLockTheRetryCode', () => {
    expect(groundCodeOf({ code: '55P03' })).toBe('LEDGER_BUSY');
  });

  it('keepsTheAlarmCodesOfTheChain', () => {
    expect(groundCodeOf(new LedgerDamagedError(3n, 4))).toBe('LEDGER_DAMAGED');
    expect(groundCodeOf(new Error('connection refused'))).toBe('LEDGER_UNAVAILABLE');
  });
});

describe('groundSentence', () => {
  it('carriesTheSevenSentencesOfTheTable', () => {
    const TABLE: Record<string, string> = {
      LEDGER_BUSY: 'Die Kette ist kurz belegt. Bitte wiederholen.',
      LEDGER_UNAVAILABLE: 'Die Kette ist derzeit nicht erreichbar. Bitte wiederholen.',
      LEDGER_DAMAGED: 'Die Nachweiskette ist nicht lückenlos. Bitte prüfen Sie das Audit-Log.',
      LEDGER_ANCHOR_MISSING: 'Es gibt keinen Anker für die Kette. Bitte prüfen.',
      LEDGER_ANCHOR_TIMEOUT: 'Die Ankerquelle antwortet nicht. Bitte wiederholen.',
      LEDGER_ANCHOR_VIOLATION: 'Die Kette passt nicht zum Anker. Bitte prüfen.',
      LEDGER_UNCONFIRMED: 'Der Nachweis konnte nicht bestätigt werden. Bitte prüfen Sie das Audit-Log.',
    };
    expect(Object.keys(TABLE).every((code) => groundSentence(code) === TABLE[code])).toBe(true);
    expect(groundSentence('etwas-andres')).toBe(TABLE.LEDGER_UNAVAILABLE);
  });
});
