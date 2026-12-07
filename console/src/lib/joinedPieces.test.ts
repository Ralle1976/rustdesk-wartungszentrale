import { describe, expect, it } from 'vitest';
import { joinedPieces } from './joinedPieces';

describe('joinedPieces', () => {
  it('gives the words joined by hyphens as pieces of their own and the rest of the line as it is', () => {
    expect(joinedPieces('Dienst-Neustart nicht ausgeführt: kein Neustart-Befehl für srv-prod-01 hinterlegt')).toEqual([
      '',
      'Dienst-Neustart',
      ' nicht ausgeführt: kein ',
      'Neustart-Befehl',
      ' für ',
      'srv-prod-01',
      ' hinterlegt',
    ]);
  });

  it('leaves a line without such a word to itself, and a dash with air around it', () => {
    expect(joinedPieces('Sitzung verbunden · Eingaben gehen an die Sitzung')).toEqual([
      'Sitzung verbunden · Eingaben gehen an die Sitzung',
    ]);
    expect(joinedPieces('10 - 12 ms')).toEqual(['10 - 12 ms']);
  });

  it('lets a chain that is too long for a line break like any other word', () => {
    const chain = `${'a'.repeat(20)}-${'b'.repeat(20)}`;
    expect(joinedPieces(chain)).toEqual([chain]);
  });
});
