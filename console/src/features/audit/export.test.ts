import { describe, expect, it } from 'vitest';
import { escapeCsvCell } from '../../lib/csv';
import type { AuditEntryView } from './service';
import { formatAuditCsv } from './export';

describe('audit CSV formatting', () => {
  it('neutralizes CSV spreadsheet formula injection and escapes special characters', () => {
    expect(escapeCsvCell('=CMD("calc")')).toBe("'=CMD(\"\"calc\"\")".startsWith("'") ? `"'=CMD(""calc"")"` : '');
    expect(escapeCsvCell('=1+1')).toBe("'=1+1");
    expect(escapeCsvCell('+SUM(A1:A2)')).toBe("'+SUM(A1:A2)");
    expect(escapeCsvCell('-2+3')).toBe("'-2+3");
    expect(escapeCsvCell('@evil')).toBe("'@evil");
    expect(escapeCsvCell('plain, with "quotes"')).toBe('"plain, with ""quotes"""');
  });

  it('formats complete CSV with header and rows', () => {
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
      },
    ];
    const csv = formatAuditCsv(entries);
    expect(csv.startsWith('seq,created_at,kind,action,actor,actor_role,device,hash,prev_hash,payload\r\n')).toBe(true);
    expect(csv).toContain('42,2026-12-01T10:00:00.000Z,ADMIN,audit_export,Prüferin,auditor');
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
