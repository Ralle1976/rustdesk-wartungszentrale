import { createHash } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type Pool } from 'pg';
import type { Context } from '../auth/context';
import type { AnchorSource } from '../ledger/ledger';
import { ANCHOR_TIMEOUT_MS } from '../ledger/ledger';
import { GENESIS_HASH } from '../ledger/chain';
import { NOT_SIGNED_IN } from '../auth/route';
import { COOKIE } from '../auth/sessions';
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
const unreadable = (): Error => new Error(`EACCES: permission denied, open '${ANCHOR_FILE}'`);

// The database behind the health. It answers the probe and the head of the ledger as the real one does (an empty
// chain), or throws what it was told to on either. The statements are kept, to see which ones were asked.
type Head = { seq: string | null; hash: string | null; count: string };
type DatabaseOptions = { fail?: { probe?: unknown; head?: unknown }; head?: Head };
function database(opts: DatabaseOptions = {}) {
  const asked: string[] = [];
  const query = async (text: string) => {
    asked.push(text);
    if (text.includes('ledger_counter')) {
      if (opts.fail?.head !== undefined) throw opts.fail.head;
      return { rows: [opts.head ?? { seq: null, hash: null, count: '0' }] };
    }
    if (opts.fail?.probe !== undefined) throw opts.fail.probe;
    return { rows: [{ '1': 1 }] };
  };
  return { pool: { query } as unknown as Pool, asked };
}

// An anchor source stands in as its one function. A broken one rejects only when it is asked, so a test that never
// gets that far leaves no rejected promise behind.
const anchorsOf = (newest: AnchorSource['newest']): AnchorSource => ({ newest });
const noAnchors = () => anchorsOf(async () => null);
const anchorAtOne = () =>
  anchorsOf(async () => ({ seq: 1n, hash: 'abc', count: 1, createdAt: '2026-12-01T10:00:00Z' }));
const brokenAnchors = (error: unknown = new Error('anchor file broken')): AnchorSource =>
  anchorsOf(() => Promise.reject(error));
const hangingAnchors = (): AnchorSource => anchorsOf(() => new Promise<never>(() => {}));

// The session of the signed-in person: one live session, found by the hash of its token.
const TOKEN = 'a'.repeat(64);
const TOKEN_HASH = createHash('sha256').update(TOKEN, 'utf8').digest('hex');
// The set of the process for a route: the database behind the health, the model of the table of the sessions, the
// anchors.
function contextFor(db: ReturnType<typeof database>, anchors: AnchorSource): Context {
  const now = new Date();
  const session = {
    id: 'session-1', person_id: 'person-1', token_hash: TOKEN_HASH, user_agent: null,
    created_at: now, last_seen_at: now, ended_at: null, verified_at: now,
    person: { name: 'Person', role: 'observer', state: 'active' },
  };
  const prisma = {
    console_session: {
      findUnique: async ({ where }: { where: { token_hash: string } }) =>
        where.token_hash === TOKEN_HASH ? session : null,
      update: async () => session,
    },
  };
  return { pool: db.pool, prisma, anchors } as unknown as Context;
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
    const health = await readHealth({ pool: database().pool, anchors: anchorAtOne() });
    expect(health.ok).toBe(true);
    expect(health.database).toEqual({ ok: true });
    expect(health.ledger).toEqual({ headSeq: '0', headHash: GENESIS_HASH, totalEntries: 0, anchorSeq: '1' });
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

  it('returnsNonZeroHeadWhenDatabaseHasEntries', async () => {
    const db = database({ head: { seq: '42', hash: 'deadbeef', count: '42' } });
    const health = await readHealth({ pool: db.pool, anchors: noAnchors() });
    expect(health.ledger).toEqual({ headSeq: '42', headHash: 'deadbeef', totalEntries: 42, anchorSeq: null });
    expect(health.ok).toBe(true);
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

  it('namesAFailedStepInFixedWordsAndKeepsTheCauseToTheLogOfTheServer', async () => {
    // The second row throws no Error at all, only text with the path of the socket in it.
    const cases: [DatabaseOptions, AnchorSource, string | undefined, string | undefined][] = [
      [{ fail: { probe: unreachable() } }, noAnchors(), 'database unreachable', 'ledger unreadable'],
      [{ fail: { probe: SOCKET } }, noAnchors(), 'database unreachable', 'ledger unreadable'],
      [{ fail: { head: unreachable() } }, noAnchors(), undefined, 'ledger unreadable'],
      [{}, brokenAnchors(unreadable()), undefined, 'anchor unreadable'],
    ];
    for (const [opts, anchors, databaseError, ledgerError] of cases) {
      const health = await readHealth({ pool: database(opts).pool, anchors });
      expect([health.ok, health.database.error, health.ledger.error]).toEqual([false, databaseError, ledgerError]);
      for (const inside of INSIDE) expect(JSON.stringify(health)).not.toContain(inside);
    }
    // The cause is where the operator looks for it, as name and code: its message stays out of the log as well.
    const logged = vi.mocked(console.error).mock.calls.map(([line]) => line).join('\n');
    expect(logged).toContain('ECONNREFUSED');
    for (const step of ['database unreachable', 'ledger unreadable', 'anchor unreadable']) expect(logged).toContain(step);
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
    // When no session cookie is provided, the session DB lookup may fail (ECONNREFUSED).
    // In that unauthenticated DB-error path we must NOT call readHealth() and MUST NOT
    // expose any internal database/ledger details. Return minimal 401 without leak.
    expect(response.status).toBe(401);
    const body = await response.json();
    expect(body).toEqual({ ok: false, error: 'service_unavailable' });
    expect(db.asked).toEqual([]);
  });

  it('answersTheHealthOfASignedInPersonAndForbidsCaching', async () => {
    state.ctx = contextFor(database(), anchorAtOne());
    const response = await health(request());
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toMatchObject({
      ok: true, database: { ok: true }, ledger: { headSeq: '0', totalEntries: 0, anchorSeq: '1' },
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

  it('returns401WhenDbFailsDuringUnauthenticatedLookup', async () => {
    // Simulate a DB connection failure during session lookup when NOT signed in.
    // The requireSignedIn guard should catch this and return 401 with minimal error,
    // never leaking database/ledger details via readHealth().
    const db = database({ fail: { probe: unreachable() } });
    state.ctx = contextFor(db, noAnchors());
    state.cookie = null;
    const response = await health(request());
    expect(response.status).toBe(401);
    const body = await response.json();
    // Must NOT contain any database/ledger internals — only minimal service_unavailable.
    expect(body).toEqual({ ok: false, error: 'service_unavailable' });
    // The database probe must NOT have been asked (readHealth was never called).
    expect(db.asked).toEqual([]);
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
