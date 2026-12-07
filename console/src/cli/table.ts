// Control characters never reach the terminal: a device can put them into its inventory.
const plain = (text: string): string => text.replace(/\p{Cc}|\p{Cf}/gu, '?');

// Plain text for the terminal: every column as wide as its widest value.
export function table(headers: string[], rows: string[][]): string {
  const cells = [headers, ...rows].map((row) => headers.map((_header, index) => plain(row[index] ?? '')));
  const widths = headers.map((_header, index) => Math.max(...cells.map((row) => row[index].length)));
  return cells.map((row) => row.map((cell, index) => cell.padEnd(widths[index])).join('  ').trimEnd()).join('\n');
}
