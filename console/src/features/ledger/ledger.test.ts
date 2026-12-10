import { describe, expect, it } from 'vitest';
import type { Pool } from 'pg';
import type { Anchor } from './anchor';
import { GENESIS_HASH } from './chain';
import { appendLedger, checkAnchor, type AnchorSource, type Queryable } from './ledger';

// Stands in for an anchor source without anchors, in tests only. Production code always passes a durable one (stage 2D).
const noAnchors: AnchorSource = { newest: async () => null };

const LOCK = 'SELECT pg_advisory_xact_lock(20261125, 1)';
const HEAD = 'SELECT (SELECT row_count FROM public.ledger_counter WHERE id = 1) AS count';
const ANCHOR_ROW = 'SELECT seq, hash, hash_vorgaenger, art, nutzlast_canonical FROM public.ledger_entry WHERE seq = $1';

// Every statement of an append by the name the tests expect; anything else keeps its text.
const names: [string, string][] = [
  ['BEGIN', 'BEGIN'], ['COMMIT', 'COMMIT'], ['ROLLBACK', 'ROLLBACK'],
  ['SET LOCAL', 'LOCK TIMEOUT'], [LOCK, 'LOCK'], [HEAD, 'HEAD'], [ANCHOR_ROW, 'ANCHOR ROW'], ['INSERT', 'INSERT'],
];
const nameOf = (text: string): string => {
  const trimmed = text.trim();
  return names.find(([start]) => trimmed.startsWith(start))?.[1] ?? `unknown: ${text}`;
};

// A pool with one client that answers the statements of an append without a database: BEGIN, the
// lock timeout, the lock, COMMIT and ROLLBACK with an empty result, the queries with an empty
// chain. statements records the name of every statement. A statement whose name is a key of
// refusals rejects with the error given there. Like pg-pool, release throws when it is called again.
function standIn(refusals: Record<string, Error>) {
  const statements: string[] = [];
  const released: boolean[] = [];
  let handedOut = false;
  const client = {
    query: async (text: string): Promise<{ rows: unknown[] }> => {
      const name = nameOf(text);
      statements.push(name);
      if (name in refusals) throw refusals[name];
      if (name.startsWith('unknown')) throw new Error(`no answer for the statement: ${text}`);
      return { rows: [] };
    },
    release: (destroy = false) => {
      if (!handedOut) throw new Error('Release called on client which has already been released to the pool');
      handedOut = false;
      released.push(destroy);
    },
  };
  const pool = { connect: async () => { handedOut = true; return client; } };
  return { pool: pool as unknown as Pool, statements, released };
}

// What an append says before it writes, and the way back when it does not write.
const UP_TO_THE_ROW = ['BEGIN', 'LOCK TIMEOUT', 'LOCK', 'HEAD'];
const ROLLBACK = 'ROLLBACK';

describe('appendLedger', () => {
  it('append_refusesWhatJsonCannotCarryBeforeConnecting', async () => {
    let connects = 0;
    const counting = {
      connect: async () => {
        connects += 1;
        throw new Error('connected');
      },
    } as unknown as Pool;
    await expect(appendLedger(counting, { kind: 'SESSION', payload: { a: undefined } }, noAnchors)).rejects.toBeInstanceOf(TypeError);
    await expect(appendLedger(counting, { kind: 'SESSION', payload: { a: NaN } }, noAnchors)).rejects.toBeInstanceOf(TypeError);
    expect(connects).toBe(0);
  });

  it('append_destroysAClientWhoseRollbackFailed', async () => {
    const insert = new Error('INSERT refused');
    const { pool, statements, released } = standIn({ INSERT: insert, ROLLBACK: new Error('ROLLBACK refused') });
    await expect(appendLedger(pool, { kind: 'SESSION', payload: {} }, noAnchors)).rejects.toBe(insert);
    expect(statements).toEqual([...UP_TO_THE_ROW, 'INSERT', ROLLBACK]);
    expect(released).toEqual([true]);
  });

  it('append_releasesAClientAfterARefusedRow', async () => {
    const insert = new Error('INSERT refused');
    const { pool, statements, released } = standIn({ INSERT: insert });
    await expect(appendLedger(pool, { kind: 'SESSION', payload: {} }, noAnchors)).rejects.toBe(insert);
    expect(statements).toEqual([...UP_TO_THE_ROW, 'INSERT', ROLLBACK]);
    expect(released).toEqual([false]);
  });

  it('append_releasesAClientWhenBeginFails', async () => {
    // No transaction is open then; the rollback costs nothing and proves that none is left.
    const begin = new Error('BEGIN refused');
    const { pool, statements, released } = standIn({ BEGIN: begin });
    await expect(appendLedger(pool, { kind: 'SESSION', payload: {} }, noAnchors)).rejects.toBe(begin);
    expect(statements).toEqual(['BEGIN', ROLLBACK]);
    expect(released).toEqual([false]);
  });

  it('append_releasesAClientWhenTheAnchorSourceFails', async () => {
    const broken = new Error('anchor file unreadable');
    const failing: AnchorSource = { newest: async () => { throw broken; } };
    const { pool, statements, released } = standIn({});
    await expect(appendLedger(pool, { kind: 'SESSION', payload: {} }, failing)).rejects.toBe(broken);
    expect(statements).toEqual(['BEGIN', 'LOCK TIMEOUT', 'LOCK', ROLLBACK]);
    expect(released).toEqual([false]);
  });
});

describe('checkAnchor', () => {
  it('checkAnchor_refusesACorruptAnchorBeforeItAsksTheDatabase', async () => {
    // Something else than an anchor must neither pass as "no anchor" nor be compared.
    const neverAsks = { query: () => { throw new Error('asked the database'); } } as unknown as Queryable;
    const corrupt: Anchor[] = [
      { seq: 1, hash: GENESIS_HASH, count: 1, createdAt: '' } as unknown as Anchor,
      // A number beyond PostgreSQL's bigint would make the database answer with a range error.
      { seq: 9223372036854775808n, hash: GENESIS_HASH, count: 9223372036854776000, createdAt: '' },
    ];
    for (const anchor of corrupt) await expect(checkAnchor(neverAsks, anchor)).rejects.toThrow(/^invalid anchor$/);
  });
});
