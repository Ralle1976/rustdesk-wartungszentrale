import { describe, expect, it } from 'vitest';
import { ALARM_CODES, alarmLine, alarmOf, LedgerAlarm, verifyAlarm, type Alarm } from './alarms';
import { AnchorMissingError, AnchorSourceTimeoutError, AnchorViolationError, LedgerDamagedError } from './ledger';
import type { ChainCheck } from './chain';

describe('ledger alarms', () => {
  it('alarmLine_putsTheCodeFirst', () => {
    const alarm: Alarm = { code: 'LEDGER_DAMAGED', detail: 'head 7, count 6' };
    expect(alarmLine(alarm)).toBe('alarm LEDGER_DAMAGED: head 7, count 6');
    // The code is the first thing after the word, so a log search finds it.
    expect(alarmLine(alarm)).toMatch(/^alarm [A-Z_]+: /);
  });

  it('alarmOf_namesEveryStateOfTheChain', () => {
    expect(alarmOf(new AnchorViolationError('behind', 9n, 12n))).toEqual({
      code: 'LEDGER_ANCHOR_VIOLATION', detail: 'comparison behind, anchor 9, head 12',
    });
    expect(alarmOf(new AnchorViolationError('mismatch', 4n, 8n))).toMatchObject({ code: 'LEDGER_ANCHOR_VIOLATION' });
    expect(alarmOf(new AnchorMissingError(3n))).toEqual({ code: 'LEDGER_ANCHOR_MISSING', detail: 'head 3' });
    expect(alarmOf(new AnchorSourceTimeoutError())).toEqual({ code: 'LEDGER_ANCHOR_TIMEOUT', detail: 'limit 5000 ms' });
    expect(alarmOf(new LedgerDamagedError(7n, 6))).toEqual({ code: 'LEDGER_DAMAGED', detail: 'head 7, count 6' });
    // The alarm of a verification keeps its own code, the error of the chain is mapped around it.
    const held = new LedgerAlarm({ code: 'LEDGER_VERIFY_FAILED', detail: 'reason HASH at entry 2' });
    expect(alarmOf(held)).toBe(held.alarm);
  });

  it('alarmOf_reportsWhatIsNotAStateOfTheChain', () => {
    expect(alarmOf(new Error('connection refused'))).toBeNull();
    expect(alarmOf('LEDGER_DAMAGED')).toBeNull();
    expect(alarmOf(null)).toBeNull();
    // A subclass of the alarm keeps the alarm it carries.
    class Detailed extends LedgerAlarm {}
    const alarm = alarmOf(new Detailed({ code: 'LEDGER_DAMAGED', detail: 'head 1, count 0' }));
    expect(alarm).toEqual({ code: 'LEDGER_DAMAGED', detail: 'head 1, count 0' });
  });

  it('verifyAlarm_answersOnlyForARefusedVerification', () => {
    expect(verifyAlarm({ ok: true, checked: 5 })).toBeNull();
    const check: ChainCheck = { ok: false, checked: 3, brokenSeq: 3n, reason: 'LINK' };
    expect(verifyAlarm(check)).toEqual({ code: 'LEDGER_VERIFY_FAILED', detail: 'reason LINK at entry 3' });
  });

  it('details_carryNumbersOfTheStateAndNoMessageOfAnError', () => {
    // A detail may name a number, a comparison or a reason, never the text of an error: that text
    // can name a file or a host, and the alarm goes to a webhook outside the server.
    const alarms = [
      alarmOf(new AnchorViolationError('mismatch', 4n, 8n)),
      alarmOf(new AnchorMissingError(3n)),
      alarmOf(new AnchorSourceTimeoutError()),
      alarmOf(new LedgerDamagedError(7n, 6)),
      verifyAlarm({ ok: false, checked: 1, brokenSeq: 1n, reason: 'GENESIS' }),
    ];
    for (const alarm of alarms) {
      expect(alarm).not.toBeNull();
      // The message of the error says more than the detail; nothing of it leaks in.
      expect(alarm!.detail).not.toContain('nothing is appended');
      expect(alarm!.detail).not.toContain('does not match');
      expect(alarm!.detail).toMatch(/^[A-Za-z0-9 ,]+$/);
      expect(ALARM_CODES).toContain(alarm!.code);
    }
  });
});
