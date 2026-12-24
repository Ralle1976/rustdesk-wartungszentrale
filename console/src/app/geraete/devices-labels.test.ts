import { describe, expect, it } from 'vitest';
import { batchMessageOf, managementModeLabel, managementModeText, tenantKindLabel, tenantLabel } from './devices-labels';

// The tenants of the Sammel-Freigabe: two houses that share a name on purpose — and even the last four
// digits of their UUIDs — so that the label has to grow until the two differ (§3.1.6, AT-W6-29).
const tenants = [
  { id: 'aaaaaaaa-1111-2222-3333-0000abcd1111', kind: 'customer', name: 'Haus Nord', deviceCount: 3 },
  { id: 'bbbbbbbb-1111-2222-3333-0000ffff1111', kind: 'customer', name: 'Haus Nord', deviceCount: 3 },
  { id: 'cccccccc-1111-2222-3333-999999999999', kind: 'internal', name: 'Haus Nord', deviceCount: 5 },
];

describe('tenantLabel', () => {
  it('grows the ending until it differs from the rival (AT-W6-29)', () => {
    const label = tenantLabel(tenants, tenants[0].id);
    expect(label).toBe('Haus Nord · Kunden-Zone · 3 Geräte · …abcd1111');
  });

  it('keeps four digits when they already differ', () => {
    const pair = [
      { id: 'aaaaaaaa-1111-2222-3333-abcd11111111', kind: 'customer', name: 'Zwilling', deviceCount: 1 },
      { id: 'bbbbbbbb-1111-2222-3333-abcd22222222', kind: 'customer', name: 'Zwilling', deviceCount: 1 },
    ];
    expect(tenantLabel(pair, pair[0].id)).toBe('Zwilling · Kunden-Zone · 1 Gerät · …1111');
  });

  it('tells the internal zone apart by its kind', () => {
    expect(tenantLabel(tenants, tenants[2].id)).toBe('Haus Nord · Interne Zone · 5 Geräte · …9999');
  });

  it('falls back to the raw id when the tenant is missing', () => {
    expect(tenantLabel(tenants, 'keine-id')).toBe('keine-id');
  });
});

describe('batchMessageOf', () => {
  const base = {
    batchId: 'batch-1',
    summary: { assigned: 0, unique: 0, refused: 0, conflict: 0, ledgerFailed: 0, updateFailed: 0, notAttempted: 0 },
    results: [],
  };

  it('is a notice only when every naming was assigned, and counts all six apart (§3.1.6)', () => {
    const message = batchMessageOf({
      ...base,
      summary: { assigned: 2, unique: 8, refused: 2, conflict: 1, ledgerFailed: 1, updateFailed: 1, notAttempted: 3 },
      results: [
        { status: 'assigned', rustdeskId: '111', ledgerSeq: '41' },
        { status: 'assigned', rustdeskId: '222', ledgerSeq: '42' },
        { status: 'conflict', rustdeskId: '333', ledgerSeq: '43', reason: { code: 'zone', message: 'Der Mandant gehört zu einer anderen Zone.' } },
        { status: 'ledger_failed', rustdeskId: '444' },
        { status: 'update_failed', rustdeskId: '555', reason: { code: 'gone', message: 'Das Gerät ist nicht mehr da.' } },
        { status: 'refused', rustdeskId: '666' },
        { status: 'not_found', rustdeskId: '777' },
        { status: 'not_attempted' },
      ],
    });
    expect(message.kind).toBe('error');
    expect(message.text).toBe(
      'Die Sammel-Freigabe ist abgeschlossen. Zugeordnet 2 · Im Konflikt 1 · Nachweis nicht geschrieben 1 · ' +
        'Gerät nicht aktualisiert 1 · Abgewiesen 2 · Nicht versucht 3.',
    );
    expect(message.link).toBe('/audit?batch=batch-1');
    expect(message.lines).toEqual([
      '111: zugeordnet (Eintrag #41).',
      '222: zugeordnet (Eintrag #42).',
      '333: im Konflikt — Der Mandant gehört zu einer anderen Zone. (Eintrag #43).',
      '444: Nachweis nicht geschrieben (kein Eintrag).',
      '555: Gerät nicht aktualisiert — Das Gerät ist nicht mehr da. (kein Eintrag).',
      '666: abgewiesen (kein Eintrag).',
      '777: unbekannt (kein Eintrag).',
      '?: nicht versucht (kein Eintrag).',
    ]);
  });

  it('is a success word when every unique device was assigned, and names the audit link', () => {
    const message = batchMessageOf({
      ...base,
      summary: { assigned: 1, unique: 1, refused: 0, conflict: 0, ledgerFailed: 0, updateFailed: 0, notAttempted: 0 },
      results: [{ status: 'assigned', rustdeskId: '999', ledgerSeq: '50' }],
    });
    expect(message.kind).toBe('notice');
    expect(message.link).toBe('/audit?batch=batch-1');
  });

  it('leaves the audit link out when no device could have written an entry', () => {
    const message = batchMessageOf({
      ...base,
      summary: { assigned: 0, unique: 2, refused: 2, conflict: 0, ledgerFailed: 0, updateFailed: 0, notAttempted: 0 },
      results: [{ status: 'refused', rustdeskId: '1' }, { status: 'refused', rustdeskId: '2' }],
    });
    expect(message.link).toBeNull();
    expect(message.kind).toBe('error');
  });
});

describe('tenantKindLabel', () => {
  it('maps internal to Eigene Geräte', () => {
    expect(tenantKindLabel('internal')).toBe('Eigene Geräte');
  });

  it('maps customer to Kunden', () => {
    expect(tenantKindLabel('customer')).toBe('Kunden');
  });

  it('passes through unknown kinds and null', () => {
    expect(tenantKindLabel('sonstwas')).toBe('sonstwas');
    expect(tenantKindLabel(null)).toBe('Kein Mandant');
  });
});

describe('managementModeLabel', () => {
  it('maps oss_only to Nur OSS-Client', () => {
    expect(managementModeLabel('oss_only')).toBe('Nur OSS-Client');
  });

  it('maps agent to Wartungs-Agent', () => {
    expect(managementModeLabel('agent')).toBe('Wartungs-Agent');
  });

  it('maps managed_fork to Managed Fork', () => {
    expect(managementModeLabel('managed_fork')).toBe('Managed Fork');
  });

  it('passes through unknown modes', () => {
    expect(managementModeLabel('unbekannt')).toBe('unbekannt');
  });
});

describe('managementModeText', () => {
  it('explains oss_only honestly without fake buttons', () => {
    const text = managementModeText('oss_only');
    expect(text).toContain('Nur OSS-Client');
    expect(text).toContain('V2.3');
  });

  it('explains agent and managed_fork', () => {
    expect(managementModeText('agent')).toContain('Wartungs-Agent');
    expect(managementModeText('managed_fork')).toContain('Managed Fork');
  });
});
