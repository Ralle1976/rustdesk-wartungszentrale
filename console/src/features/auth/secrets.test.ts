import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { RECOVERY_CODES, WORD_MS, hashSecret, newCode, newWord, normaliseSecret } from './secrets';

const sha256 = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex');

describe('secrets', () => {
  it('normaliseSecret_ignoresCaseDashesAndSpace', () => {
    expect(normaliseSecret('  ABCD-EFGH ')).toBe('abcdefgh');
    expect(normaliseSecret('abcd efgh')).toBe('abcdefgh');
  });

  it('hashSecret_isSha256OfTheNormalisedSecret', () => {
    expect(hashSecret('ABCD-EFGH')).toBe('9c56cc51b374c3ba189210d5b6d4bf57790d351c96c47c02190ecf1e430635ab');
    expect(hashSecret('abcd-efgh')).toBe(sha256('abcdefgh'));
    expect(hashSecret('ABCD-EFGI')).not.toBe(hashSecret('ABCD-EFGH'));
  });

  it('newWord_hasTwentyHexCharactersInFourGroups', () => {
    const word = newWord();
    expect(word).toMatch(/^[0-9a-f]{5}(-[0-9a-f]{5}){3}$/);
    expect(newWord()).not.toBe(word);
  });

  it('newCode_hasThirtyTwoHexCharactersInFourGroups', () => {
    const code = newCode();
    expect(code).toMatch(/^[0-9a-f]{8}(-[0-9a-f]{8}){3}$/);
    expect(newCode()).not.toBe(code);
  });

  it('constants_nameTheCountsAndTheTime', () => {
    expect(RECOVERY_CODES).toBe(10);
    expect(WORD_MS).toBe(15 * 60_000);
  });
});
