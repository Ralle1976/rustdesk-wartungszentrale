import type { ChainCheck } from './chain';
import { ANCHOR_TIMEOUT_MS, AnchorMissingError, AnchorSourceTimeoutError, AnchorViolationError, LedgerDamagedError } from './ledger';

// The five states in which the chain can no longer be appended to or no longer trusted. The codes are fixed: the
// log of the application names them, the operators look for them, and the interface of stage 2C shows them.
export const ALARM_CODES = [
  'LEDGER_ANCHOR_VIOLATION', 'LEDGER_ANCHOR_MISSING', 'LEDGER_ANCHOR_TIMEOUT', 'LEDGER_DAMAGED', 'LEDGER_VERIFY_FAILED',
] as const;
export type AlarmCode = (typeof ALARM_CODES)[number];

// The detail holds numbers of the state only: an anchor, a head, a count, a reason, an entry. Never a field of a
// device, and never the message of an error, which can name a file.
export type Alarm = { code: AlarmCode; detail: string };

// One line per alarm, the code first, so that it can be looked for.
export const alarmLine = (alarm: Alarm): string => `alarm ${alarm.code}: ${alarm.detail}`;

// A verification that failed: thrown by whoever wanted to trust the chain and could not (anchor create).
export class LedgerAlarm extends Error {
  constructor(readonly alarm: Alarm) {
    super(alarmLine(alarm));
    this.name = 'LedgerAlarm';
  }
}

// The alarm of a verification (verifyLedger) that is not ok: the reason and the entry that failed.
export function verifyAlarm(check: ChainCheck): Alarm | null {
  return check.ok ? null : { code: 'LEDGER_VERIFY_FAILED', detail: `reason ${check.reason} at entry ${check.brokenSeq}` };
}

// The alarm an error names: the four errors of the ledger (stage 2A) and a refused verification. Anything else
// is no alarm of the chain and is reported like every other failure.
export function alarmOf(error: unknown): Alarm | null {
  if (error instanceof LedgerAlarm) return error.alarm;
  if (error instanceof AnchorViolationError) {
    return { code: 'LEDGER_ANCHOR_VIOLATION', detail: `comparison ${error.comparison}, anchor ${error.anchorSeq}, head ${error.headSeq}` };
  }
  if (error instanceof AnchorMissingError) return { code: 'LEDGER_ANCHOR_MISSING', detail: `head ${error.headSeq}` };
  if (error instanceof AnchorSourceTimeoutError) return { code: 'LEDGER_ANCHOR_TIMEOUT', detail: `limit ${ANCHOR_TIMEOUT_MS} ms` };
  if (error instanceof LedgerDamagedError) return { code: 'LEDGER_DAMAGED', detail: `head ${error.headSeq}, count ${error.count}` };
  return null;
}
