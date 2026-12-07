import { describe, expect, it } from 'vitest';
import { table } from './table';

describe('table', () => {
  it('table_padsColumnsAndMasksControlCharacters', () => {
    const out = table(
      ['Zone', 'Name'],
      [
        ['kunden', 'PC\n01'],
        ['intern', 'Langer-Name'],
      ],
    );
    expect(out).toBe(
      ['Zone    Name', 'kunden  PC?01', 'intern  Langer-Name'].join('\n'),
    );
  });
});
