import { describe, expect, it } from 'vitest';
import { formatSessionsCsv } from './sessionExport';
import type { SessionRow } from './sessions';

// One ended session of the list, with the fields a session may leave empty.
const row = (other: Partial<SessionRow> = {}): SessionRow => ({
  rustdeskId: '234567890',
  deviceUuid: 'MDAwMDAwMDAtMDAwMC00MDAwLTgwMDAtMDAwMDAwMDAwMDAy',
  connId: '853',
  zone: 'kunden',
  sessionNo: 1,
  startedAt: '2026-12-09T08:15:00.000Z',
  endedAt: '2026-12-09T08:30:00.000Z',
  durationSeconds: 900,
  complete: true,
  hostname: 'BERLIN-CAD-01',
  tenantName: 'Musterbau GmbH',
  ...other,
});

describe('formatSessionsCsv', () => {
  it('sessionsCsv_opensWithABomSoASpreadsheetReadsTheGermanWords', () => {
    const csv = formatSessionsCsv([row()]);
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    expect(csv.slice(1).startsWith('Sitzung,Gerät,RustDesk-ID,Mandant,Zone,Begonnen,Beendet,Dauer (Sekunden),Zustand')).toBe(true);
  });

  it('sessionsCsv_writesOneLinePerSessionInTheWordsOfThePage', () => {
    const lines = formatSessionsCsv([row()]).slice(1).split('\r\n');
    expect(lines[1]).toContain('BERLIN-CAD-01');
    expect(lines[1]).toContain('Musterbau GmbH');
    expect(lines[1]).toContain('Kunden');
    expect(lines[1]).toContain('09.12.2026');
    expect(lines[1]).toContain('beendet');
    expect(lines[1]).toContain('900');
  });

  it('sessionsCsv_leavesEmptyWhatASessionHasNot', () => {
    const lines = formatSessionsCsv([
      row({ complete: null, endedAt: null, durationSeconds: null, hostname: null, tenantName: null }),
    ]).slice(1).split('\r\n');
    // No end, no duration, no names: the state still says what the session is. The start keeps its comma
    // inside a quoted cell, so the empty cells stand close together after it.
    expect(lines[1]).toMatch(/^1,,234567890,,Kunden,/);
    expect(lines[1]).toMatch(/,,,noch offen$/);
  });

  it('sessionsCsv_quotesACellThatSpeaksForItself', () => {
    const lines = formatSessionsCsv([row({ hostname: 'CAD, Bau 4' })]).slice(1).split('\r\n');
    expect(lines[1]).toContain('"CAD, Bau 4"');
    // A cell that begins like a formula is neutralized (lib/csv): Excel reads it as text.
    const guarded = formatSessionsCsv([row({ hostname: '=SUMME(A1)' })]).slice(1).split('\r\n');
    expect(guarded[1]).toContain("'=SUMME(A1)");
  });
});
