import { createHash } from 'node:crypto';

// 64 zeros: the predecessor of the first entry and the hash of an empty chain.
export const GENESIS_HASH = '0'.repeat(64);

export type LedgerKind = 'SESSION' | 'ADMIN';

export type ChainEntry = { seq: bigint; hash: string; prevHash: string; kind: LedgerKind; payloadCanonical: string };

// Sorted keys at every level and no optional spaces: the same value always gives the same text.
// The numbers have JavaScript's own spelling (that of JSON.stringify), not the one of RFC 8785:
// only Node hashes here, so that is right, and an independent verifier must use the same spelling.
// Values JSON cannot carry are refused, where JSON.stringify would drop them silently. Properties
// that JSON.stringify skips as well, symbol keys and non-enumerable ones, are skipped here too.
export function canonicalJson(value: unknown): string {
  return canonical(value, new Set());
}

function canonical(value: unknown, ancestors: Set<object>): string {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return JSON.stringify(value);
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new TypeError('payload has a number that is not finite');
    // JavaScript has already rounded such a literal to a representable integer: nobody could check the value later.
    if (Number.isInteger(value) && !Number.isSafeInteger(value)) throw new TypeError('payload has an integer that is too large for a JSON number; pass it as text');
    // -0 is written as 0, the one spelling JSON has for zero.
    return JSON.stringify(value);
  }
  if (typeof value !== 'object') throw new TypeError(`payload has a ${typeof value}, which JSON cannot carry`);
  if (ancestors.has(value)) throw new TypeError('payload refers to itself');
  const nested = new Set(ancestors).add(value);
  if (Array.isArray(value)) return `[${Array.from(value, (item) => canonical(item, nested)).join(',')}]`;
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) throw new TypeError('payload has an object that is not plain');
  const record = value as Record<string, unknown>;
  return `{${Object.keys(record).sort().map((key) => `${JSON.stringify(key)}:${canonical(record[key], nested)}`).join(',')}}`;
}

// The trigger ledger_entry_check computes exactly this text over the UTF-8 bytes; keep both in step.
// The kind is part of the text: an entry cannot be turned into one of another kind without breaking the hash.
export function entryHash(seq: bigint, prevHash: string, kind: LedgerKind, payloadCanonical: string): string {
  return createHash('sha256').update(`${seq}\n${prevHash}\n${kind}\n${payloadCanonical}`, 'utf8').digest('hex');
}

export function buildEntry(seq: bigint, prevHash: string, kind: LedgerKind, payload: unknown): { hash: string; payloadCanonical: string } {
  const payloadCanonical = canonicalJson(payload);
  return { hash: entryHash(seq, prevHash, kind, payloadCanonical), payloadCanonical };
}

export type ChainCheck =
  | { ok: true; checked: number }
  | { ok: false; checked: number; brokenSeq: bigint; reason: 'GENESIS' | 'GAP' | 'LINK' | 'HASH' | 'CANON' };

// The canonical form of a stored text, or null when the text is not JSON or carries a value JSON cannot.
function canonicalOf(text: string): string | null {
  try {
    return canonicalJson(JSON.parse(text));
  } catch {
    return null;
  }
}

// Numbers without gaps, links and hashes in one pass, for the complete chain from row 1 in the
// order of its numbers (the caller selects with ORDER BY seq, see verifyLedger). checked counts
// the rows examined, the broken one included. The first row after a gap is the one that reports it.
export function verifyChain(entries: ChainEntry[]): ChainCheck {
  for (const [index, entry] of entries.entries()) {
    const broken = (reason: 'GENESIS' | 'GAP' | 'LINK' | 'HASH' | 'CANON'): ChainCheck =>
      ({ ok: false, checked: index + 1, brokenSeq: entry.seq, reason });
    if (entry.seq !== BigInt(index + 1)) return broken('GAP');
    const expectedPrev = index === 0 ? GENESIS_HASH : entries[index - 1].hash;
    if (entry.prevHash !== expectedPrev) return broken(index === 0 ? 'GENESIS' : 'LINK');
    if (entryHash(entry.seq, entry.prevHash, entry.kind, entry.payloadCanonical) !== entry.hash) return broken('HASH');
    // The trigger hashes the text it is given: a row written straight into the table in another
    // spelling, with duplicate keys for example, has a fitting hash and would verify without this.
    if (canonicalOf(entry.payloadCanonical) !== entry.payloadCanonical) return broken('CANON');
  }
  return { ok: true, checked: entries.length };
}
