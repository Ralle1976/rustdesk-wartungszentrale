import { describe, expect, it } from 'vitest';
import { addressTag, readAddressTagKey } from './addressTag';

function messageOf(source: Partial<NodeJS.ProcessEnv>): string {
  try {
    readAddressTagKey(source);
  } catch (error) {
    return (error as Error).message;
  }
  return '';
}

describe('address tag', () => {
  it('addressTag_isStableForAKeyAndAnAddressAndTellsOthersApart', () => {
    expect(addressTag('ein-schluessel-der-tests-32-zeichen-lang', '203.0.113.10')).toMatch(/^[0-9a-f]{16}$/);
    // Stable, so that the entry of today and the one of next year can be told apart by address.
    expect(addressTag('ein-schluessel-der-tests-32-zeichen-lang', '203.0.113.10'))
      .toBe(addressTag('ein-schluessel-der-tests-32-zeichen-lang', '203.0.113.10'));
    expect(addressTag('ein-schluessel-der-tests-32-zeichen-lang', '203.0.113.10'))
      .not.toBe(addressTag('ein-schluessel-der-tests-32-zeichen-lang', '203.0.113.11'));
    expect(addressTag('ein-schluessel-der-tests-32-zeichen-lang', '203.0.113.10'))
      .not.toBe(addressTag('ein-anderer-schluessel-der-tests-32-zeichen', '203.0.113.10'));
  });

  it('readAddressTagKey_refusesAMissingOrAShortVariable', () => {
    // The exact message proves that the key is not echoed.
    expect(messageOf({})).toBe('Missing environment variable ADDRESS_TAG_KEY');
    expect(messageOf({ ADDRESS_TAG_KEY: '' })).toBe('Missing environment variable ADDRESS_TAG_KEY');
    expect(messageOf({ ADDRESS_TAG_KEY: 'zu kurz' })).toBe('ADDRESS_TAG_KEY must have at least 32 characters');
    expect(messageOf({ ADDRESS_TAG_KEY: 'k'.repeat(31) })).toBe('ADDRESS_TAG_KEY must have at least 32 characters');
  });

  it('readAddressTagKey_refusesAKeyOfFewDifferentCharacters', () => {
    // Long enough by count. The exact message proves that they are refused for their few different characters, and
    // it echoes no character of the key.
    for (const key of [' '.repeat(32), 'a'.repeat(40), 'ab'.repeat(20)]) {
      expect(messageOf({ ADDRESS_TAG_KEY: key })).toBe('ADDRESS_TAG_KEY must have at least 8 different characters');
    }
    // Seven different characters among 35 are still too few, however long the key is.
    expect(messageOf({ ADDRESS_TAG_KEY: 'abcdefg'.repeat(5) })).toBe('ADDRESS_TAG_KEY must have at least 8 different characters');
    // Eight different characters among 32 are a key, and among 100 as well: the count does not grow with the length.
    const key = 'abcdefgh'.repeat(4);
    expect(readAddressTagKey({ ADDRESS_TAG_KEY: key })).toBe(key);
    const long = `${key}${key}${key}abcd`;
    expect(readAddressTagKey({ ADDRESS_TAG_KEY: long })).toBe(long);
  });
});
