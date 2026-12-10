import { describe, expect, it } from 'vitest';
import { escapeCsvCell } from '../../lib/csv';
import type { AuditEntryView } from './service';
import { formatAuditCsv } from './export';

// The cells of the audit export (wave 6, V-73/V-78): every leading formula character and every leading
// newline and semicolon is neutralized with a tick, and the header and its rows keep the same column count.
describe('audit CSV formatting', () => {
  it('neutralizes formula, newline and semicolon at the start of a cell', () => {
    expect(escapeCsvCell('=CMD("calc")')).toBe('"\'=CMD(""calc"")"');
    expect(escapeCsvCell('=1+1')).toBe("'=1+1");
    expect(escapeCsvCell('+SUM(A1:A2)')).toBe("'+SUM(A1:A2)");
    expect(escapeCsvCell('-2+3')).toBe("'-2+3");
    expect(escapeCsvCell('@evil')).toBe("'@evil");
    expect(escapeCsvCell(';cmd')).toBe("';cmd");
    expect(escapeCsvCell('\ttabbed')).toBe("'\ttabbed");
    expect(escapeCsvCell('\rcarriage')).toBe("\"'\rcarriage\"");
    expect(escapeCsvCell('\nnewline')).toBe("\"'\nnewline\"");
    expect(escapeCsvCell('plain, with "quotes"')).toBe('"plain, with ""quotes"""');
  });

  it('formats complete CSV with header, rows and the wave 6 column', () => {
    const entries: AuditEntryView[] = [
      {
        seq: '42',
        hash: 'a'.repeat(64),
        prevHash: 'b'.repeat(64),
        kind: 'ADMIN',
        actionType: 'audit_export',
        actor: 'Prüferin',
        actorRole: 'auditor',
        deviceRef: null,
        createdAt: '2026-12-01T10:00:00.000Z',
        payload: { type: 'audit_export' },
        payloadCanonical: '{"type":"audit_export"}',
        assignBatchLine: null,
        assignEffectLine: null,
      },
    ];
    const csv = formatAuditCsv(entries);
    expect(csv.startsWith('seq,created_at,kind,action,actor,actor_role,device,Wirksamkeit (Stand des Exports),hash,prev_hash,payload\r\n')).toBe(true);
    expect(csv).toContain('42,2026-12-01T10:00:00.000Z,ADMIN,audit_export,Prüferin,auditor');
    // A row keeps the column count of the header even with the empty cells of wave 6.
    expect(csv.split('\r\n')[1].split(',').length).toBe(11);
  });

  it('carries the lines of the wave 6 of an assignment into its row', () => {
    const csv = formatAuditCsv([
      {
        seq: '7',
        hash: 'a'.repeat(64),
        prevHash: 'b'.repeat(64),
        kind: 'ADMIN',
        actionType: 'device_assign',
        actor: 'Anna Beispiel',
        actorRole: 'owner',
        deviceRef: '234567890',
        createdAt: '2026-12-01T10:00:00.000Z',
        payload: { type: 'device_assign' },
        payloadCanonical: '{"type":"device_assign"}',
        assignBatchLine: 'Teil einer Sammelzuordnung (Position 2 von 4)',
        assignEffectLine: 'wirksam',
      },
    ]);
    const row = csv.split('\r\n')[1];
    expect(row).toContain('wirksam');
    // The export carries the effectiveness only; the batch line belongs to the list and the detail page.
    expect(row).not.toContain('Sammelzuordnung');
    expect(row.split(',').length).toBe(11);
  });

  it('names the device of a report of a device in the column of the device', () => {
    const csv = formatAuditCsv([
      {
        seq: '42',
        hash: 'a'.repeat(64),
        prevHash: 'b'.repeat(64),
        kind: 'SESSION',
        actionType: 'connection',
        actor: null,
        actorRole: null,
        deviceRef: '410200301',
        createdAt: '2026-12-01T10:00:00.000Z',
        payload: { type: 'connection', reported: { id: '410200301' } },
        payloadCanonical: '{"type":"connection"}',
      },
    ]);
    expect(csv).toContain('42,2026-12-01T10:00:00.000Z,SESSION,connection,,,410200301,');
  });
});
