import { describe, expect, it } from 'vitest';
import { GENESIS_HASH, buildEntry, canonicalJson, entryHash, verifyChain, type ChainEntry } from './chain';

// Values computed outside the application (see the plan): SHA-256 over the UTF-8 text of a SESSION entry.
const HASH_FIRST = 'd368be436d3e9f4d649078568e5cbdf27c3b940d5d7ccfde5ff329e2e17a971b';
const HASH_FIRST_UMLAUT = '820ba4ea96b90564e7db1d6acfd5fec9c922020e20df1964ca4cbfd6b5e6011e';
const HASH_SECOND = 'a09710a840088d8329216e3a5710d4252ff203b0866f9b6477366b4c820dd388';

// A payload that refers to itself.
const circular: Record<string, unknown> = {};
circular.self = circular;

// A linked chain of `count` entries, as appendLedger() will store it.
function linkedEntries(count: number): ChainEntry[] {
  const entries: ChainEntry[] = [];
  let prevHash = GENESIS_HASH;
  for (let seq = 1n; seq <= BigInt(count); seq += 1n) {
    const { hash, payloadCanonical } = buildEntry(seq, prevHash, 'SESSION', { seq: Number(seq) });
    entries.push({ seq, hash, prevHash, kind: 'SESSION', payloadCanonical });
    prevHash = hash;
  }
  return entries;
}

describe('canonicalJson', () => {
  it('canonicalJson_sortsKeysAtEveryLevel', () => {
    expect(canonicalJson({ b: 1, a: { d: 2, c: [3] } })).toBe('{"a":{"c":[3],"d":2},"b":1}');
  });

  it('canonicalJson_keepsText', () => {
    expect(canonicalJson({ name: 'Büro-PC 💻', 'größe': 'mäßig' })).toBe('{"größe":"mäßig","name":"Büro-PC 💻"}');
  });

  it('canonicalJson_writesNumbersAsJavaScriptDoes', () => {
    expect(canonicalJson({ a: 1.5, b: -7, c: 1e-7 })).toBe('{"a":1.5,"b":-7,"c":1e-7}');
  });

  it('canonicalJson_acceptsAnEmptyObjectAndAnEmptyArray', () => {
    expect(canonicalJson({})).toBe('{}');
    expect(canonicalJson([])).toBe('[]');
    expect(canonicalJson({ a: {}, b: [] })).toBe('{"a":{},"b":[]}');
  });

  it('canonicalJson_keepsKeysThatDifferOnlyByCase', () => {
    // Sorted by their character codes: the upper-case key comes first.
    expect(canonicalJson({ a: 1, A: 2, b: 3 })).toBe('{"A":2,"a":1,"b":3}');
  });

  it('canonicalJson_acceptsASharedReference', () => {
    // The same object under two keys is not a cycle.
    const shared = { x: 1 };
    expect(canonicalJson({ left: shared, right: shared })).toBe('{"left":{"x":1},"right":{"x":1}}');
  });

  it('canonicalJson_writesNegativeZeroAsZero', () => {
    expect(canonicalJson({ a: -0 })).toBe('{"a":0}');
  });

  // The last number is read as 9007199254740992 by JavaScript: nobody could check the value later.
  it.each<[string, unknown]>([
    [' undefined', { a: undefined }],
    [' a bigint', { a: 1n }],
    [' NaN', { a: NaN }],
    [' a circular reference', circular],
    [' a Date', { at: new Date() }],
    [' a hole in an array', { a: [1, , 2] }],
    [' an integer beyond the safe range', { a: 9007199254740993 }],
  ])('canonicalJson_refuses%s', (_value, payload) => {
    expect(() => canonicalJson(payload)).toThrow(TypeError);
    expect(() => canonicalJson(payload)).toThrow(/^payload /);
  });
});

describe('entryHash', () => {
  it('entryHash_knownVector', () => {
    expect(GENESIS_HASH).toMatch(/^0{64}$/);
    // Number, newline, previous hash, newline, kind, newline, payload: the text the trigger hashes as well.
    expect(entryHash(1n, GENESIS_HASH, 'SESSION', '{}')).toBe(HASH_FIRST);
    expect(entryHash(1n, GENESIS_HASH, 'SESSION', '{"name":"Büro"}')).toBe(HASH_FIRST_UMLAUT);
    expect(entryHash(2n, HASH_FIRST, 'SESSION', '{}')).toBe(HASH_SECOND);
    // The canonical form of a payload leads to exactly that text.
    expect(buildEntry(1n, GENESIS_HASH, 'SESSION', { name: 'Büro' })).toEqual({
      hash: HASH_FIRST_UMLAUT,
      payloadCanonical: '{"name":"Büro"}',
    });
  });
});

describe('verifyChain', () => {
  it('verifyChain_acceptsEmptyChain', () => {
    expect(verifyChain([])).toEqual({ ok: true, checked: 0 });
  });

  it('verifyChain_acceptsLinkedRows', () => {
    expect(verifyChain(linkedEntries(3))).toEqual({ ok: true, checked: 3 });
  });

  it('verifyChain_reportsChangedHash', () => {
    const entries = linkedEntries(3);
    entries[1] = { ...entries[1], hash: 'f'.repeat(64) };
    expect(verifyChain(entries)).toEqual({ ok: false, checked: 2, brokenSeq: 2n, reason: 'HASH' });
  });

  it('verifyChain_reportsChangedKind', () => {
    // The stored hash was left alone, but the entry claims another kind.
    const entries = linkedEntries(3);
    entries[1] = { ...entries[1], kind: 'ADMIN' };
    expect(verifyChain(entries)).toEqual({ ok: false, checked: 2, brokenSeq: 2n, reason: 'HASH' });
  });

  it('verifyChain_reportsBrokenLink', () => {
    const entries = linkedEntries(3);
    entries[2] = { ...entries[2], prevHash: 'f'.repeat(64) };
    expect(verifyChain(entries)).toEqual({ ok: false, checked: 3, brokenSeq: 3n, reason: 'LINK' });
  });

  it('verifyChain_reportsWrongGenesis', () => {
    const entries = linkedEntries(1);
    entries[0] = { ...entries[0], prevHash: 'f'.repeat(64) };
    expect(verifyChain(entries)).toEqual({ ok: false, checked: 1, brokenSeq: 1n, reason: 'GENESIS' });
  });

  it('verifyChain_reportsGap', () => {
    const entries = linkedEntries(4);
    entries.splice(2, 1);
    expect(verifyChain(entries)).toEqual({ ok: false, checked: 3, brokenSeq: 4n, reason: 'GAP' });
  });

  it('verifyChain_reportsAChainThatDoesNotStartAtOne', () => {
    // The caller selects with ORDER BY seq: a chain that begins later is not complete.
    expect(verifyChain(linkedEntries(3).slice(1))).toEqual({ ok: false, checked: 1, brokenSeq: 2n, reason: 'GAP' });
  });

  it('verifyChain_reportsTextNotInCanonicalForm', () => {
    // Written straight into the table with a fitting hash: two keys with the same name.
    const text = '{"a":1,"a":2}';
    const entry: ChainEntry = { seq: 1n, hash: entryHash(1n, GENESIS_HASH, 'SESSION', text), prevHash: GENESIS_HASH, kind: 'SESSION', payloadCanonical: text };
    expect(verifyChain([entry])).toEqual({ ok: false, checked: 1, brokenSeq: 1n, reason: 'CANON' });
  });
});
