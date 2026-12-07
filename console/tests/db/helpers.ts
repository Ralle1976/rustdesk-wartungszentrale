import type { Client, DatabaseError, Pool } from 'pg';
import { GENESIS_HASH, type ChainEntry } from '../../src/features/ledger/chain';
import type { Anchor } from '../../src/features/ledger/anchor';
import { appendLedger, createAnchor, type AnchorSource, type NewLedgerEntry } from '../../src/features/ledger/ledger';

// The ledger is named with its schema everywhere here: a temporary table of the same name in a
// session must never stand in for it.
export const INSERT =
  'INSERT INTO public.ledger_entry (seq, hash, hash_vorgaenger, art, nutzlast_canonical) VALUES ($1, $2, $3, $4, $5)';

export const threeEntries: NewLedgerEntry[] = [
  { kind: 'SESSION', payload: { device: 'Büro-PC 💻', seconds: 90 } },
  { kind: 'ADMIN', payload: { changed: 'Aufbewahrung' } },
  { kind: 'SESSION', payload: { device: 'Laptop', seconds: 0 } },
];

// Back to an empty chain, whatever a test left behind (a switched-off trigger included). All of it
// in one transaction: when one statement fails, none stays in effect for the next test.
export async function resetLedger(owner: Client): Promise<void> {
  await owner.query('BEGIN');
  try {
    await owner.query('ALTER TABLE public.ledger_entry ENABLE TRIGGER ALL');
    await owner.query('ALTER TABLE public.ledger_entry DISABLE TRIGGER ledger_entry_immutable_truncate');
    await owner.query('TRUNCATE public.ledger_entry');
    await owner.query('ALTER TABLE public.ledger_entry ENABLE TRIGGER ledger_entry_immutable_truncate');
    await owner.query('COMMIT');
  } catch (error) {
    // The rollback may fail as well when the connection is gone; the first error is the one to show.
    await owner.query('ROLLBACK').catch(() => undefined);
    throw error;
  }
}

// Resolves to the SQLSTATE of the failure, or '00000' when the statement went through.
export async function sqlstate(statement: Promise<unknown>): Promise<string | undefined> {
  try {
    await statement;
    return '00000';
  } catch (error) {
    return (error as DatabaseError).code;
  }
}

// Resolves to the error of a refused call; fails the test when the call goes through.
export async function refusedBy(promise: Promise<unknown>): Promise<Error> {
  try {
    await promise;
  } catch (error) {
    return error as Error;
  }
  throw new Error('expected the call to be refused');
}

// Stands in for an anchor source, in tests only. Production code always passes a durable one (stage 2D).
// A source without anchors is allowed on an empty chain only.
export const noAnchors: AnchorSource = { newest: async () => null };
export const anchoredAt = (anchor: Anchor): AnchorSource => ({ newest: async () => anchor });

// The anchor the rollout creates on the empty chain, right after the migration. It says nothing
// about later entries and stays valid for every chain that grows from there.
export const emptyAnchor: Anchor = { seq: 0n, hash: GENESIS_HASH, count: 0, createdAt: '2026-11-25T12:00:00.000Z' };

// An anchor store in memory, in tests only.
export class Anchors implements AnchorSource {
  anchor: Anchor | null = null;
  newest(): Promise<Anchor | null> {
    return Promise.resolve(this.anchor);
  }
}

// The store as the rollout leaves it: the first anchor is made on the empty chain, right after
// the migration. From then on the store is never empty; createAnchor refuses a chain without one.
export async function rolledOut(pool: Pool): Promise<Anchors> {
  const store = new Anchors();
  store.anchor = await createAnchor(pool, store);
  return store;
}

// Appends, then stores a new anchor, as an operator would at the end of a day.
export async function append(pool: Pool, entry: NewLedgerEntry, store: Anchors): Promise<ChainEntry> {
  const appended = await appendLedger(pool, entry, store);
  store.anchor = await createAnchor(pool, store);
  return appended;
}
