import { describe, expect, it } from 'vitest';
import { GENESIS_HASH, buildEntry, type ChainEntry } from './chain';
import { compareAnchor, isAnchor, type Anchor } from './anchor';
import type { LedgerHead } from './ledger';

// An entry with the number 3, as it stands at the end of a chain of three.
const atThree = ((): ChainEntry => {
  const { hash, payloadCanonical } = buildEntry(3n, 'a'.repeat(64), 'SESSION', { seq: 3 });
  return { seq: 3n, hash, prevHash: 'a'.repeat(64), kind: 'SESSION', payloadCanonical };
})();
const anchor: Anchor = { seq: 3n, hash: atThree.hash, count: 3, createdAt: '2026-11-25T12:00:00.000Z' };
const empty: Anchor = { seq: 0n, hash: GENESIS_HASH, count: 0, createdAt: '2026-11-25T12:00:00.000Z' };
// A head that ends at `seq`; its number of rows is the same unless the test says otherwise.
const head = (seq: bigint, hash: string, count = Number(seq)): LedgerHead => ({ seq, hash, count });

describe('compareAnchor', () => {
  it('compareAnchor_ok', () => {
    expect(compareAnchor(anchor, head(3n, atThree.hash), atThree)).toBe('ok');
    expect(compareAnchor(anchor, head(4n, 'b'.repeat(64)), atThree)).toBe('ok');
  });

  it('compareAnchor_acceptsAnchorOnEmptyChain', () => {
    // An anchor made on the empty chain says nothing about later entries.
    expect(compareAnchor(empty, head(0n, GENESIS_HASH), null)).toBe('ok');
    expect(compareAnchor(empty, head(3n, 'b'.repeat(64)), null)).toBe('ok');
  });

  it('compareAnchor_behind', () => {
    expect(compareAnchor(anchor, head(2n, 'c'.repeat(64)), null)).toBe('behind');
  });

  it('compareAnchor_mismatch', () => {
    expect(compareAnchor(anchor, head(4n, 'b'.repeat(64)), { ...atThree, hash: 'd'.repeat(64) })).toBe('mismatch');
    // Rewritten with matching hashes: a different entry at the anchor's number is still not the anchored one.
    const other = buildEntry(3n, 'a'.repeat(64), 'SESSION', { seq: 33 });
    expect(compareAnchor(anchor, head(4n, 'b'.repeat(64)), { seq: 3n, prevHash: 'a'.repeat(64), kind: 'SESSION', ...other })).toBe('mismatch');
    // The stored hash was left alone, but the entry itself was changed.
    expect(compareAnchor(anchor, head(4n, 'b'.repeat(64)), { ...atThree, payloadCanonical: '{"seq":99}' })).toBe('mismatch');
    expect(compareAnchor(anchor, head(4n, 'b'.repeat(64)), null)).toBe('mismatch');
    // The head ends exactly at the anchor, but no row stands there.
    expect(compareAnchor(anchor, head(3n, atThree.hash), null)).toBe('mismatch');
    // Another predecessor, with a fitting hash of its own: still not the anchored entry.
    const reParented = buildEntry(3n, 'e'.repeat(64), 'SESSION', { seq: 3 });
    expect(compareAnchor(anchor, head(4n, 'b'.repeat(64)), { seq: 3n, prevHash: 'e'.repeat(64), kind: 'SESSION', ...reParented })).toBe('mismatch');
  });

  it('compareAnchor_countsTheRowsBeforeTheAnchor', () => {
    // The entry at the anchor is unchanged; a row before it is gone, which only the count shows.
    expect(compareAnchor(anchor, head(3n, atThree.hash, 2), atThree)).toBe('mismatch');
  });
});

describe('isAnchor', () => {
  it('isAnchor_acceptsAnAnchorOfTheRightShape', () => {
    expect(isAnchor(anchor)).toBe(true);
    expect(isAnchor(empty)).toBe(true);
  });

  it('isAnchor_refusesEveryOtherShape', () => {
    // Read from a file as JSON, the number arrives as a JSON number, not as the bigint the comparison works with.
    const fromFile = JSON.parse(JSON.stringify(anchor, (_key, value: unknown) => (typeof value === 'bigint' ? Number(value) : value)));
    const corrupt: Anchor[] = [
      fromFile,
      { ...anchor, seq: -1n },
      { ...anchor, hash: 'A'.repeat(64) },
      { ...anchor, hash: 'a'.repeat(63) },
      { ...anchor, count: -1 },
      { ...anchor, count: 1.5 },
      { ...anchor, seq: 0n },
      { ...anchor, seq: 0n, hash: GENESIS_HASH },
    ];
    for (const value of corrupt) expect(isAnchor(value)).toBe(false);
  });

  it('isAnchor_refusesANumberBeyondTheRangeOfADatabaseColumn', () => {
    // PostgreSQL's bigint ends at 2^63 - 1: with a larger number the database answers with a range
    // error, not the anchor with "invalid anchor". The count fits the number (JavaScript has already
    // rounded both), so only this rule refuses the anchor.
    const beyond = { seq: 9223372036854775808n, hash: 'b'.repeat(64), count: 9223372036854776000, createdAt: '2026-11-25T12:00:00.000Z' };
    expect(isAnchor(beyond)).toBe(false);
  });

  it('isAnchor_refusesACountOtherThanTheLastNumber', () => {
    // A sound chain has as many rows as its last number. An anchor made by hand with a smaller count
    // would get past the comparison of the counts in compareAnchor().
    expect(isAnchor({ ...anchor, count: 2 })).toBe(false);
    expect(isAnchor({ ...anchor, count: 4 })).toBe(false);
  });

  it('isAnchor_refusesATimeThatIsNotText', () => {
    for (const createdAt of [undefined, 1761550800000, null]) {
      expect(isAnchor({ ...anchor, createdAt } as unknown as Anchor)).toBe(false);
    }
  });
});
