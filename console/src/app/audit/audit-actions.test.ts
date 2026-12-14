import { describe, expect, it } from 'vitest';
import type { AuditIntegrityReport } from '../../features/audit/service';
import { auditDeviceLink } from '../../features/devices/sessions';
import { auditFilterValues, describeVerifyResult, toParams } from './audit-actions';
import { EMPTY_FILTER } from './auditLabels';

const reportWith = (
  chainOk: boolean,
  status: AuditIntegrityReport['anchor']['status'],
): AuditIntegrityReport => ({
  chain: { ok: chainOk, checked: 46, brokenSeq: chainOk ? null : '12', reason: chainOk ? null : 'HASH' },
  head: { seq: '46', hash: 'a'.repeat(64), count: 46 },
  anchor: { present: status !== 'missing', seq: status === 'missing' ? null : '12', createdAt: null, status },
});

describe('toParams', () => {
  it('sends nothing for an empty filter', () => {
    expect([...toParams(EMPTY_FILTER).keys()]).toEqual([]);
  });

  it('names the fields as the API reads them and trims what was typed', () => {
    const params = toParams({ ...EMPTY_FILTER, kind: 'ADMIN', actor: ' anna ', q: 'abcd' });
    expect(Object.fromEntries(params)).toEqual({ kind: 'ADMIN', actor: 'anna', q: 'abcd' });
  });
});

describe('auditFilterValues', () => {
  it('reads the link of a device back as the filter of exactly this device, signs included', () => {
    // The sessions and the device page build their link with auditDeviceLink.
    const target = new URL(auditDeviceLink('123 456', 'a+b/c=', 'intern'), 'https://wartung.test');
    expect(auditFilterValues(Object.fromEntries(target.searchParams))).toMatchObject({
      device: '123 456',
      uuid: 'a+b/c=',
      zone: 'intern',
    });
  });
});

describe('describeVerifyResult', () => {
  it('names what it went over and confirms the integrity only when the chain and the external anchor agree', () => {
    expect(describeVerifyResult(reportWith(true, 'ok'))).toBe('46 Einträge bis #46, Kette und Anker stimmen überein.');
    const one = reportWith(true, 'ok');
    one.chain.checked = 1;
    one.head = { seq: '1', hash: 'b'.repeat(64), count: 1 };
    expect(describeVerifyResult(one)).toBe('1 Eintrag bis #1, Kette und Anker stimmen überein.');
    const empty = reportWith(true, 'ok');
    empty.chain.checked = 0;
    empty.head = { seq: '0', hash: '', count: 0 };
    expect(describeVerifyResult(empty)).toBe('Die Kette ist leer (0 Einträge), Kette und Anker stimmen überein.');
    // An anchor on number 0 beside entries secures none of them: the line names it and confirms no agreement.
    const zero = reportWith(true, 'ok');
    zero.anchor = { ...zero.anchor, seq: '0' };
    expect(describeVerifyResult(zero)).toBe(
      '46 Einträge bis #46, die Kette ist intakt. Ein Anker, der Einträge sichert, fehlt noch.',
    );
  });

  it('says the chain is whole and what is the matter with the anchor', () => {
    expect(describeVerifyResult(reportWith(true, 'missing'))).toBe(
      '46 Einträge bis #46, die Kette ist intakt. Einen externen Anker gibt es noch nicht.',
    );
    expect(describeVerifyResult(reportWith(true, 'error'))).toBe(
      '46 Einträge bis #46, die Kette ist intakt. Den externen Anker konnte die Prüfung nicht lesen.',
    );
    for (const status of ['behind', 'diverged'] as const) {
      expect(describeVerifyResult(reportWith(true, status))).toBe(
        '46 Einträge bis #46, die Kette ist intakt. Der externe Anker stimmt aber nicht mit ihr überein.',
      );
    }
  });

  it('leaves a broken chain to the red line of the page', () => {
    expect(describeVerifyResult(reportWith(false, 'ok'))).toBeNull();
  });
});
