// One CSV cell for both exports (audit log and sessions): RFC 4180 quoting and neutralized spreadsheet
// formula injection (CWE-1236). A cell that begins like a formula gets a tick so that Excel reads it as text.
export function escapeCsvCell(value: string): string {
  const safe = /^[=+\-@\t\r\n;]/.test(value) ? `'${value}` : value;
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replaceAll('"', '""')}"`;
  }
  return safe;
}
