import { describe, expect, it } from 'vitest';
import type { AdminDeviceRow } from '../admin/devices';
import { formatDevicesCsv } from './deviceExport';

// A device of the list, with the fields the file carries.
const device = (other: Partial<AdminDeviceRow> = {}): AdminDeviceRow => ({
  id: 'd-1',
  rustdeskId: '234567890',
  deviceUuid: 'MDAwMDAwMDAtMDAwMC00MDAwLTgwMDAtMDAwMDAwMDAwMDAy',
  zone: 'kunden',
  state: 'active',
  onlineStatus: 'online',
  tenantId: 't-1',
  tenantName: 'Musterbau GmbH',
  tenantKind: 'customer',
  hostname: 'BERLIN-CAD-01',
  os: 'Windows 11',
  cpu: 'AMD Ryzen 7',
  memory: '32 GB',
  username: 'a.beispiel',
  clientVersion: '1.5.3',
  firstSeenAt: '2026-12-01T08:00:00.000Z',
  lastSeenAt: '2026-12-10T07:30:00.000Z',
  addressTagLast: '0123456789abcdef',
  addressChanged: false,
  groupId: null,
  groupName: null,
  managementMode: 'oss_only',
  alias: null,
  notes: null,
  ...other,
});

describe('the CSV of the device inventory', () => {
  it('devicesCsv_opensWithABomSoASpreadsheetReadsTheGermanWords', () => {
    const csv = formatDevicesCsv([]);
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    expect(csv.slice(1).startsWith('RustDesk-ID,Hostname,Zone,Mandant,Status,Letzter Heartbeat,Erstkontakt')).toBe(true);
  });

  it('devicesCsv_writesOneLinePerDeviceInTheWordsOfThePage', () => {
    const lines = formatDevicesCsv([device()]).slice(1).split('\r\n');
    expect(lines[1]).toContain('234567890');
    expect(lines[1]).toContain('BERLIN-CAD-01');
    expect(lines[1]).toContain('Kunden-Zone');
    expect(lines[1]).toContain('Musterbau GmbH');
    expect(lines[1]).toContain('online');
    expect(lines[1]).toContain('10.12.2026');
    expect(lines[1]).toContain('Windows 11');
    expect(lines[1]).toContain('1.5.3');
    expect(lines[1]).toContain('a.beispiel');
    expect(lines[1]).toContain('32 GB');
  });

  it('devicesCsv_leavesEmptyWhatTheClientNeverSent', () => {
    const lines = formatDevicesCsv([
      device({ hostname: null, tenantName: null, os: null, username: null, cpu: null, memory: null, clientVersion: null }),
    ])
      .slice(1)
      .split('\r\n');
    // No name, no customer, no inventory: the status still says what the device is.
    expect(lines[1]).toMatch(/^234567890,,Kunden-Zone,,online,/);
  });

  it('devicesCsv_namesTheAddressChangeOfTheList', () => {
    const lines = formatDevicesCsv([device({ addressChanged: true })]).slice(1).split('\r\n');
    expect(lines[1].endsWith(',ja')).toBe(true);
    const quiet = formatDevicesCsv([device({ addressChanged: false })]).slice(1).split('\r\n');
    expect(quiet[1].endsWith(',')).toBe(true);
  });

  it('devicesCsv_quotesACellThatSpeaksForItself', () => {
    const lines = formatDevicesCsv([device({ hostname: 'CAD, Bau 4' })]).slice(1).split('\r\n');
    expect(lines[1]).toContain('"CAD, Bau 4"');
    // A cell that begins like a formula is neutralized (lib/csv): Excel reads it as text.
    const guarded = formatDevicesCsv([device({ tenantName: '=SUMME(A1)' })]).slice(1).split('\r\n');
    expect(guarded[1]).toContain("'=SUMME(A1)");
  });
});
