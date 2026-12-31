import { createHash } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type Pool } from 'pg';
import type { Context } from '../auth/context';
import type { AnchorSource } from '../ledger/ledger';
import { ANCHOR_TIMEOUT_MS } from '../ledger/ledger';
import { GENESIS_HASH, entryHash } from '../ledger/chain';
import { NOT_SIGNED_IN, Refused, handle } from '../auth/route';
import { COOKIE } from '../auth/sessions';
import { RateLimited } from '../devices/limit';
import { GET as health } from '../../app/api/health/route';
import { GET as ping } from '../../app/api/health/ping/route';
import { readHealth } from './health';

// The routes answer through the set of the process and read the cookie of the request through next/headers; both
// stand in here. The health, the guard and the session are the real code, on models of the database and of the
// table of the sessions.
const state = vi.hoisted(() => ({ cookie: null as string | null, ctx: null as Context | null }));
vi.mock('next/headers', () => ({
  headers: async () => new Headers(state.cookie === null ? {} : { cookie: state.cookie }),
}));
vi.mock('../auth/context', () => ({ context: async () => state.ctx }));

// What the messages of real errors carry: the address of the database, the path of its socket, the path of the
// anchor file. None of it may reach an answer.
const SOCKET = '/var/run/postgresql/.s.PGSQL.5432';
const ANCHOR_FILE = '/var/lib/wartung-anchor/ankers.jsonl';
const INSIDE = ['192.0.2.10:5432', SOCKET, ANCHOR_FILE];
const unreachable = (): Error => {
  const error = new Error(`connect ECONNREFUSED 192.0.2.10:5432 (${SOCKET})`);
  return Object.assign(error, { code: 'ECONNREFUSED' });
};
// What Prisma throws when it cannot reach the database: the code names the cause, the message names the address.
const prismaUnreachable = (): Error =>
  Object.assign(new Error(`Can't reach database server at 192.0.2.10:5432 (${SOCKET})`), {
    name: 'PrismaClientKnownRequestError',
    code: 'P1001',
  });
const unreadable = (): Error => new Error(`EACCES: permission denied, open '${ANCHOR_FILE}'`);

// The session of the signed-in person: one live session, found by the hash of its token.
const TOKEN = 'a'.repeat(64);
const TOKEN_HASH = createHash('sha256').update(TOKEN, 'utf8').digest('hex');

// One entry of the chain with the hash it has. An anchor must fit the entry at its number, so the anchor and the
// row at that number carry the same hash.
const PAYLOAD = '{"geraet":"kunde-1"}';
const ENTRY_HASH = entryHash(1n, GENESIS_HASH, 'SESSION', PAYLOAD);
const ENTRY_ROW = { seq: '1', hash: ENTRY_HASH, hash_vorgaenger: GENESIS_HASH, art: 'SESSION', nutzlast_canonical: PAYLOAD };
// A second entry with the same number and another hash: the anchor at that number no longer fits it.
const OTHER_HASH = entryHash(1n, GENESIS_HASH, 'SESSION', '{"geraet":"kunde-2"}');
const OTHER_ROW = { seq: '1', hash: OTHER_HASH, hash_vorgaenger: GENESIS_HASH, art: 'SESSION', nutzlast_canonical: '{"geraet":"kunde-2"}' };
// The head of a chain with one entry: one row, and the last entry has the number 1.
const HEALTHY_HEAD = { seq: '1', hash: ENTRY_HASH, count: '1' };

// The database behind the health. The pool and the table of the sessions live in the same PostgreSQL: with it down,
// both fail, and the lookup of the session throws first. The pool answers the probe, the head of the ledger and the
// entry at the number of the anchor as the real one does. The statements are kept, to see which ones were asked.
type Head = { seq: string | null; hash: string | null; count: string };
type Row = { seq: string; hash: string; hash_vorgaenger: string; art: string; nutzlast_canonical: string };
type DatabaseOptions = {
  fail?: { probe?: unknown; head?: unknown; entry?: unknown; session?: unknown };
  head?: Head;
  entry?: Row | null;
  down?: boolean;
};
function database(opts: DatabaseOptions = {}) {
  const asked: string[] = [];
  const query = async (text: string) => {
    asked.push(text);
    if (opts.down) throw unreachable();
    if (text.includes('ledger_counter')) {
      if (opts.fail?.head !== undefined) throw opts.fail.head;
      return { rows: [opts.head ?? { seq: null, hash: null, count: '0' }] };
    }
    if (text.includes('FROM public.ledger_entry WHERE seq = $1')) {
      if (opts.fail?.entry !== undefined) throw opts.fail.entry;
      return { rows: opts.entry ? [opts.entry] : [] };
    }
    if (opts.fail?.probe !== undefined) throw opts.fail.probe;
    return { rows: [{ '1': 1 }] };
  };
  const now = new Date();
  const session = {
    id: 'session-1', person_id: 'person-1', token_hash: TOKEN_HASH, user_agent: null,
    created_at: now, last_seen_at: now, ended_at: null, verified_at: now,
    person: { name: 'Person', role: 'observer', state: 'active' },
  };
  const prisma = {
    console_session: {
      findUnique: async ({ where }: { where: { token_hash: string } }) => {
        if (opts.down) throw prismaUnreachable();
        if (opts.fail?.session !== undefined) throw opts.fail.session;
        return where.token_hash === TOKEN_HASH ? session : null;
      },
      update: async () => session,
    },
  };
  return { pool: { query } as unknown as Pool, prisma, asked };
}

// An anchor source stands in as its one function. A broken one rejects only when it is asked, so a test that never
// gets that far leaves no rejected promise behind.
const anchorsOf = (newest: AnchorSource['newest']): AnchorSource => ({ newest });
const noAnchors = () => anchorsOf(async () => null);
// The anchor of the healthy chain: it vouches for the entry at its number.
const anchorAtOne = () => anchorsOf(async () => ({ seq: 1n, hash: ENTRY_HASH, count: 1, createdAt: '2026-12-01T10:00:00Z' }));
// An anchor of a chain that has one entry more: the chain ended before it (a restored database).
const anchorAtTwo = () => anchorsOf(async () => ({ seq: 2n, hash: entryHash(2n, ENTRY_HASH, 'SESSION', PAYLOAD), count: 2, createdAt: '2026-12-01T10:00:00Z' }));
const brokenAnchors = (error: unknown = new Error('anchor file broken')): AnchorSource =>
  anchorsOf(() => Promise.reject(error));
const hangingAnchors = (): AnchorSource => anchorsOf(() => new Promise<never>(() => {}));

// The set of the process for a route: the database behind the health, the model of the table of the sessions, the
// anchors.
function contextFor(db: ReturnType<typeof database>, anchors: AnchorSource): Context {
  return { pool: db.pool, prisma: db.prisma, anchors } as unknown as Context;
}

beforeEach(() => {
  // Signed in, unless a test says otherwise. A failed step is reported on the console of the server; the tests
  // read that line where they need it.
  state.cookie = `${COOKIE}=${TOKEN}`;
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  state.ctx = null;
});

describe('readHealth', () => {
  it('reportsEverythingHealthyWhenDbAndLedgerAndAnchorAreFine', async () => {
    const db = database({ head: HEALTHY_HEAD, entry: ENTRY_ROW });
    const health = await readHealth({ pool: db.pool, anchors: anchorAtOne() });
    expect(health.ok).toBe(true);
    expect(health.database).toEqual({ ok: true });
    expect(health.ledger).toEqual({ headSeq: '1', headHash: ENTRY_HASH, totalEntries: 1, anchorSeq: '1' });
    expect(typeof health.checkedAt).toBe('string');
  });

  it('reportsHealthyWithoutAnchorWhenChainIsEmpty', async () => {
    const health = await readHealth({ pool: database().pool, anchors: noAnchors() });
    expect(health.ok).toBe(true);
    expect(health.database).toEqual({ ok: true });
    expect(health.ledger.anchorSeq).toBeNull();
    expect(health.ledger.error).toBeUndefined();
  });

  it('marksDatabaseDownAndReadsNothingMoreWhenTheProbeFails', async () => {
    const db = database({ fail: { probe: new Error('connection refused') } });
    const newest = vi.fn(async () => null);
    const health = await readHealth({ pool: db.pool, anchors: anchorsOf(newest) });
    expect(health).toEqual({
      ok: false,
      database: { ok: false, error: 'database unreachable' },
      ledger: { headSeq: '0', headHash: '', totalEntries: 0, anchorSeq: null, error: 'ledger unreadable' },
      checkedAt: expect.any(String),
    });
    // The ledger is in the database: the head is not asked for again, and the anchor is not asked for at all.
    expect(db.asked).toHaveLength(1);
    expect(newest).not.toHaveBeenCalled();
  });

  it('marksTheLedgerUnreadableWhenTheProbePassesButTheHeadDoesNot', async () => {
    const db = database({ fail: { head: new Error('relation "public.ledger_counter" does not exist') } });
    const newest = vi.fn(async () => null);
    const health = await readHealth({ pool: db.pool, anchors: anchorsOf(newest) });
    expect(health.ok).toBe(false);
    expect(health.database).toEqual({ ok: true });
    expect(health.ledger.error).toBe('ledger unreadable');
    // The anchor is read after the head, never without it.
    expect(newest).not.toHaveBeenCalled();
  });

  it('marksLedgerUnhealthyWhenAnchorIsBroken', async () => {
    const health = await readHealth({ pool: database().pool, anchors: brokenAnchors() });
    expect(health.ok).toBe(false);
    expect(health.database).toEqual({ ok: true });
    expect(health.ledger.error).toBe('anchor unreadable');
  });

  it('readsTheHeadOfAChainWithEntries', async () => {
    const db = database({ head: HEALTHY_HEAD, entry: ENTRY_ROW });
    const health = await readHealth({ pool: db.pool, anchors: anchorAtOne() });
    expect(health.ledger).toEqual({ headSeq: '1', headHash: ENTRY_HASH, totalEntries: 1, anchorSeq: '1' });
    expect(health.ok).toBe(true);
  });

  it('asksTheDatabaseForTheHeadAndTheEntryAtTheAnchorOnly', async () => {
    const db = database({ head: HEALTHY_HEAD, entry: ENTRY_ROW });
    await readHealth({ pool: db.pool, anchors: anchorAtOne() });
    // The probe, the head and the entry at the number of the anchor: nothing that grows with the chain.
    expect(db.asked).toHaveLength(3);
    expect(db.asked.filter((text) => text.includes('WHERE seq = $1'))).toHaveLength(1);
  });

  it('stopsWaitingForAnAnchorSourceThatHangs', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const pending = readHealth({ pool: database().pool, anchors: hangingAnchors() });
      await vi.advanceTimersByTimeAsync(ANCHOR_TIMEOUT_MS);
      const health = await pending;
      expect(health.ok).toBe(false);
      expect(health.ledger.error).toBe('anchor unreadable');
    } finally {
      vi.useRealTimers();
    }
  });

  it('marksTheChainDamagedWhenTheRowsDoNotMatchTheLastNumber', async () => {
    // Three entries, two rows: one was deleted behind the trigger, and nothing is appended any more.
    const db = database({ head: { seq: '3', hash: ENTRY_HASH, count: '2' } });
    const health = await readHealth({ pool: db.pool, anchors: anchorAtOne() });
    expect(health.ok).toBe(false);
    expect(health.database).toEqual({ ok: true });
    expect(health.ledger.error).toBe('ledger damaged');
  });

  it('marksTheChainDamagedWhenTheCounterRowIsMissing', async () => {
    // Without a row in public.ledger_counter the counter reads zero rows while the chain has entries.
    const db = database({ head: { seq: '3', hash: ENTRY_HASH, count: '0' } });
    const health = await readHealth({ pool: db.pool, anchors: anchorAtOne() });
    expect(health.ok).toBe(false);
    expect(health.ledger.error).toBe('ledger damaged');
  });

  it('marksTheAnchorMissingWhenTheChainHasEntriesAndNoAnchor', async () => {
    const db = database({ head: HEALTHY_HEAD, entry: ENTRY_ROW });
    const health = await readHealth({ pool: db.pool, anchors: noAnchors() });
    expect(health.ok).toBe(false);
    expect(health.database).toEqual({ ok: true });
    expect(health.ledger.error).toBe('anchor missing');
    expect(health.ledger.anchorSeq).toBeNull();
  });

  it('marksTheAnchorMismatchWhenTheChainEndedBeforeItsAnchor', async () => {
    // A restored database: the chain ends before the anchor that vouched for it.
    const db = database({ head: HEALTHY_HEAD, entry: ENTRY_ROW });
    const health = await readHealth({ pool: db.pool, anchors: anchorAtTwo() });
    expect(health.ok).toBe(false);
    expect(health.database).toEqual({ ok: true });
    expect(health.ledger.error).toBe('anchor mismatch');
    expect(health.ledger.anchorSeq).toBe('2');
  });

  it('marksTheAnchorMismatchWhenTheEntryAtItsNumberChanged', async () => {
    // Another entry stands at the number of the anchor.
    const db = database({ head: { seq: '1', hash: OTHER_HASH, count: '1' }, entry: OTHER_ROW });
    const health = await readHealth({ pool: db.pool, anchors: anchorAtOne() });
    expect(health.ok).toBe(false);
    expect(health.database).toEqual({ ok: true });
    expect(health.ledger.error).toBe('anchor mismatch');
  });

  it('namesAFailedStepInFixedWordsAndKeepsTheCauseToTheLogOfTheServer', async () => {
    // The second row throws no Error at all, only text with the path of the socket in it.
    const cases: [DatabaseOptions, AnchorSource, string | undefined, string | undefined][] = [
      [{ fail: { probe: unreachable() } }, noAnchors(), 'database unreachable', 'ledger unreadable'],
      [{ fail: { probe: SOCKET } }, noAnchors(), 'database unreachable', 'ledger unreadable'],
      [{ fail: { head: unreachable() } }, noAnchors(), undefined, 'ledger unreadable'],
      [{}, brokenAnchors(unreadable()), undefined, 'anchor unreadable'],
      [{ head: { seq: '3', hash: ENTRY_HASH, count: '2' } }, anchorAtOne(), undefined, 'ledger damaged'],
      [{ head: HEALTHY_HEAD }, noAnchors(), undefined, 'anchor missing'],
      [{ head: HEALTHY_HEAD, entry: ENTRY_ROW }, anchorAtTwo(), undefined, 'anchor mismatch'],
    ];
    for (const [opts, anchors, databaseError, ledgerError] of cases) {
      const health = await readHealth({ pool: database(opts).pool, anchors });
      expect([health.ok, health.database.error, health.ledger.error]).toEqual([false, databaseError, ledgerError]);
      for (const inside of INSIDE) expect(JSON.stringify(health)).not.toContain(inside);
    }
    // The cause is where the operator looks for it, as name and code: its message stays out of the log as well.
    const logged = vi.mocked(console.error).mock.calls.map(([line]) => line).join('\n');
    expect(logged).toContain('ECONNREFUSED');
    for (const step of ['database unreachable', 'ledger unreadable', 'anchor unreadable', 'ledger damaged', 'anchor missing', 'anchor mismatch']) {
      expect(logged).toContain(step);
    }
    for (const inside of INSIDE) expect(logged).not.toContain(inside);
  });
});

describe('GET /api/health', () => {
  const request = () => new Request('https://console.test/api/health');

  it('refusesWithoutASessionAndAsksTheDatabaseNothing', async () => {
    const db = database();
    state.ctx = contextFor(db, noAnchors());
    state.cookie = null;
    const response = await health(request());
    expect(response.status).toBe(401);
    expect(response.headers.get('cache-control')).toBe('no-store');
    const text = await response.text();
    expect(JSON.parse(text)).toEqual({ error: NOT_SIGNED_IN });
    expect(db.asked).toEqual([]);
    // Nothing of the chain reaches a caller without a session.
    for (const key of ['headSeq', 'headHash', 'anchorSeq', 'totalEntries']) expect(text).not.toContain(key);
  });

  it('answersTheHealthOfASignedInPersonAndForbidsCaching', async () => {
    const db = database({ head: HEALTHY_HEAD, entry: ENTRY_ROW });
    state.ctx = contextFor(db, anchorAtOne());
    const response = await health(request());
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toMatchObject({
      ok: true, database: { ok: true }, ledger: { headSeq: '1', totalEntries: 1, anchorSeq: '1' },
    });
  });

  it('answers503WhenAStepFailsAndNamesNoCause', async () => {
    const db = database({ fail: { probe: unreachable() } });
    state.ctx = contextFor(db, noAnchors());
    const response = await health(request());
    expect(response.status).toBe(503);
    expect(response.headers.get('cache-control')).toBe('no-store');
    const text = await response.text();
    expect(JSON.parse(text)).toMatchObject({ ok: false, database: { ok: false, error: 'database unreachable' } });
    for (const inside of INSIDE) expect(text).not.toContain(inside);
  });

  it('answersTheDocumentedStatusWhenTheDatabaseIsDownBeforeTheSession', async () => {
    // The session is looked up first and fails first: the state of the chain must still be named.
    const db = database({ down: true });
    state.ctx = contextFor(db, noAnchors());
    const response = await health(request());
    expect(response.status).toBe(503);
    expect(response.headers.get('cache-control')).toBe('no-store');
    const text = await response.text();
    expect(JSON.parse(text)).toMatchObject({
      ok: false,
      database: { ok: false, error: 'database unreachable' },
      ledger: { headSeq: '0', headHash: '', totalEntries: 0, anchorSeq: null, error: 'ledger unreadable' },
    });
    for (const inside of INSIDE) expect(text).not.toContain(inside);
  });

  it('answersTheGenericFailureWhenTheSessionFailsAndTheDatabaseAnswers', async () => {
    // The database is there, the session is not readable: the failure of the route is the honest answer.
    const db = database({ fail: { session: prismaUnreachable() } });
    state.ctx = contextFor(db, anchorAtOne());
    const response = await health(request());
    expect(response.status).toBe(503);
    expect(response.headers.get('cache-control')).toBe('no-store');
    const text = await response.text();
    expect(JSON.parse(text)).not.toHaveProperty('ledger');
    for (const inside of INSIDE) expect(text).not.toContain(inside);
  });

  it('answers503WhenTheChainIsDamaged', async () => {
    const db = database({ head: { seq: '3', hash: ENTRY_HASH, count: '2' } });
    state.ctx = contextFor(db, anchorAtOne());
    const response = await health(request());
    expect(response.status).toBe(503);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toMatchObject({ ok: false, ledger: { error: 'ledger damaged' } });
  });
});

describe('handle', () => {
  const request = () => new Request('https://console.test/api/health');
  const ctx = {} as Context;

  it('neverLetsARefusalALimitOrAFailureBeCached', async () => {
    const refused = await handle(request(), async () => {
      throw new Refused(NOT_SIGNED_IN, 401);
    }, async () => ctx);
    expect(refused.status).toBe(401);
    expect(refused.headers.get('cache-control')).toBe('no-store');

    const limited = await handle(request(), async () => {
      throw new RateLimited(30);
    }, async () => ctx);
    expect(limited.status).toBe(429);
    expect(limited.headers.get('cache-control')).toBe('no-store');

    const failed = await handle(request(), async () => {
      throw new Error('something broke');
    }, async () => ctx);
    expect(failed.status).toBe(503);
    expect(failed.headers.get('cache-control')).toBe('no-store');
  });
});

describe('GET /api/health/ping', () => {
  it('answersEveryoneWithoutASessionAndTellsNothingButThatTheServerAnswers', async () => {
    const db = database();
    state.ctx = contextFor(db, noAnchors());
    state.cookie = null;
    const response = await ping();
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    const body = await response.json();
    // No version, no host, no state of the database or of the ledger: only that the server answers, and when.
    expect(Object.keys(body)).toEqual(['ok', 'checkedAt']);
    expect(body.ok).toBe(true);
    expect(new Date(body.checkedAt).toString()).not.toBe('Invalid Date');
    expect(db.asked).toEqual([]);
  });
});
