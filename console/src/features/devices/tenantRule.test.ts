import { describe, expect, it } from 'vitest';
import { TENANT_NAME_SENTENCE, tenantContractStatus, tenantNameVerdict } from './tenantRule';

// The rule of a new tenant in its pure parts: what it stores, what it refuses and in which words — shared by the
// devices page and the command line, so these sentences are asserted once, here. The database parts of the same
// steps stand in admin.db.test.ts and tests/db/mandanten-cli.db.test.ts.
describe('tenantNameVerdict', () => {
  it('storesTheNameWithoutTheSpacesAroundIt', () => {
    expect(tenantNameVerdict('  Müller GmbH  ')).toEqual({ ok: true, name: 'Müller GmbH' });
    expect(tenantNameVerdict('Müller GmbH')).toEqual({ ok: true, name: 'Müller GmbH' });
    // The limit counts code points, not UTF-16 units: 200 emoji are 200 characters.
    expect(tenantNameVerdict('💻'.repeat(200))).toEqual({ ok: true, name: '💻'.repeat(200) });
    expect(tenantNameVerdict('x'.repeat(200))).toEqual({ ok: true, name: 'x'.repeat(200) });
  });

  it('refusesWhatThePageRefuses', () => {
    expect(tenantNameVerdict('')).toEqual({ ok: false });
    expect(tenantNameVerdict('   ')).toEqual({ ok: false });
    expect(tenantNameVerdict('x'.repeat(201))).toEqual({ ok: false });
    // A control character anywhere in the name: it would reach the export and the audit list as it is.
    expect(tenantNameVerdict('Müller\u0007 GmbH')).toEqual({ ok: false });
    expect(tenantNameVerdict('Zeile\nund Zeile')).toEqual({ ok: false });
    expect(TENANT_NAME_SENTENCE).toBe(
      'Der Mandantenname muss 1 bis 200 Zeichen enthalten und darf keine Steuerzeichen führen.',
    );
  });
});

describe('tenantContractStatus', () => {
  it('fallsBackToActiveWhenNothingIsLeft', () => {
    expect(tenantContractStatus(undefined)).toBe('active');
    expect(tenantContractStatus('')).toBe('active');
    expect(tenantContractStatus('   ')).toBe('active');
  });

  it('storesWhatWasGivenWithoutSpacesAndNeverMoreThan64Characters', () => {
    expect(tenantContractStatus('  ruhend  ')).toBe('ruhend');
    expect(tenantContractStatus('x'.repeat(64))).toBe('x'.repeat(64));
    expect(tenantContractStatus('x'.repeat(80))).toBe('x'.repeat(64));
  });
});
