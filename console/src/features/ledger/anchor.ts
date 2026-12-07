import { GENESIS_HASH, entryHash, type ChainEntry } from './chain';
// Type only: at run time this file depends on nothing but the chain.
import type { LedgerHead } from './ledger';

// A copy of the chain's head kept outside the system (stage 2D). The hash and the count take part
// in the comparison; createdAt is for the person who reads it.
export type Anchor = { seq: bigint; hash: string; count: number; createdAt: string };

// ok: the entry at the anchor is unchanged and the chain still has as many rows as at the anchor.
// behind: the chain ends before the anchor (a restored backup, a removed tail).
// mismatch: a different entry stands at the anchor's number; or no row stands there although the
// head reached the number; or the row no longer fits its stored hash; or there are fewer rows than
// at the anchor (a row before the anchor was deleted).
export type AnchorComparison = 'ok' | 'behind' | 'mismatch';

// The largest number the ledger takes, that of a bigint column of PostgreSQL. A larger one would
// make the database answer with a range error instead of the anchor being refused here.
const MAX_SEQ = 9223372036854775807n;

// An anchor has exactly this shape. One read from a corrupt file must not pass as an anchor: JSON
// gives its number as a JS number, for example, where the comparison works with a bigint.
export function isAnchor(value: Anchor): boolean {
  if (!value || typeof value !== 'object') return false;
  if (typeof value.seq !== 'bigint' || value.seq < 0n || value.seq > MAX_SEQ) return false;
  if (typeof value.hash !== 'string' || !/^[0-9a-f]{64}$/.test(value.hash)) return false;
  if (typeof value.count !== 'number' || !Number.isInteger(value.count) || value.count < 0) return false;
  if (typeof value.createdAt !== 'string') return false;
  if (value.seq === 0n) {
    // An anchor on the empty chain always says: no entry, and the hash of the empty chain.
    return value.hash === GENESIS_HASH && value.count === 0;
  }
  // A sound chain has as many rows as the number of its last entry. An anchor made by hand with
  // another count would get past the comparison of the counts in compareAnchor().
  return BigInt(value.count) === value.seq;
}

export function compareAnchor(anchor: Anchor, head: LedgerHead, entryAtAnchor: ChainEntry | null): AnchorComparison {
  // An anchor made on the empty chain says nothing about later entries and stays valid.
  if (anchor.seq === 0n) return 'ok';
  if (head.seq < anchor.seq) return 'behind';
  // Fewer rows than at the anchor: one before it was deleted, although the entry at the anchor is unchanged.
  if (head.count < anchor.count) return 'mismatch';
  if (!entryAtAnchor || entryAtAnchor.hash !== anchor.hash) return 'mismatch';
  // The stored hash was left alone, but the entry itself was changed.
  return entryHash(entryAtAnchor.seq, entryAtAnchor.prevHash, entryAtAnchor.kind, entryAtAnchor.payloadCanonical) === entryAtAnchor.hash ? 'ok' : 'mismatch';
}
