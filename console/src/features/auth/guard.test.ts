import { createHash } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// The guard reads the cookie of the incoming request through next/headers and answers a page
// through next/navigation. Both stand in here; the session itself is read by the real code of
// sessions.ts against a small model of the table.
const state = vi.hoisted(() => ({ cookie: null as string | null }));
vi.mock('next/headers', () => ({
  headers: async () => new Headers(state.cookie === null ? {} : { cookie: state.cookie }),
}));
// redirect of a page is an answer, not an error: next throws with it. The guard test catches the
// throw and reads the target.
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw { redirectedTo: to };
  },
}));

import type { Context } from './context';
import { requireFresh, requireSession, requireSignedIn } from './guard';
import { CONFIRMATION_REQUIRED, NEEDS_CONFIRMATION, NOT_SIGNED_IN, Refused } from './route';
import { COOKIE, FRESH_MS, sessionCookie } from './sessions';

// The guard reads the session with the time of the moment: a row that is older than the idle
// time is dead before the test ever asks. The timestamps of the rows move with the clock.
const TOKEN = 'a'.repeat(64);
const TOKEN_HASH = createHash('sha256').update(TOKEN, 'utf8').digest('hex');

type SessionRow = {
  person: { name: string; role: string; state: string };
  verified_at: Date | null;
  created_at?: Date;
  last_seen_at?: Date;
  ended_at?: Date | null;
};

// The model of the table: one session that is found by the hash of its token, or none.
function contextFor(row: SessionRow | null): Context {
  const full = row === null ? null : {
    id: 'session-1', person_id: 'person-1', token_hash: TOKEN_HASH, user_agent: null,
    created_at: row.created_at ?? new Date(), last_seen_at: row.last_seen_at ?? new Date(), ended_at: row.ended_at ?? null,
    verified_at: row.verified_at, person: row.person,
  };
  const prisma = {
    console_session: {
      findUnique: async ({ where }: { where: { token_hash: string } }) =>
        full !== null && where.token_hash === full.token_hash ? full : null,
      update: async () => full,
    },
  };
  return { prisma } as unknown as Context;
}

const signedInAs = (role: string, verifiedAt: Date | null = new Date()): Context =>
  contextFor({ person: { name: 'Person', role, state: 'active' }, verified_at: verifiedAt });

beforeEach(() => {
  state.cookie = `${COOKIE}=${TOKEN}`;
});

describe('guard of the console', () => {
  it('requireSignedIn_refusesWithoutASession', async () => {
    const missing = async (ctx: Context) => {
      try {
        await requireSignedIn(ctx);
      } catch (error) {
        return error;
      }
      return null;
    };
    // No cookie at all, a cookie that is not a token, and a token nobody holds: the same answer.
    state.cookie = null;
    let error = (await missing(contextFor(null))) as Refused;
    expect(error).toBeInstanceOf(Refused);
    expect([error.status, error.message]).toEqual([401, NOT_SIGNED_IN]);

    state.cookie = `${COOKIE}=not-a-token`;
    expect(await missing(signedInAs('owner'))).toBeInstanceOf(Refused);

    state.cookie = `${COOKIE}=${TOKEN}`;
    error = (await missing(contextFor(null))) as Refused;
    expect([error.status, error.message]).toEqual([401, NOT_SIGNED_IN]);
  });

  it('requireSignedIn_namesThePersonOfTheSession', async () => {
    const me = await requireSignedIn(signedInAs('technician'));
    expect(me).toMatchObject({ personId: 'person-1', name: 'Person', role: 'technician', sessionId: 'session-1' });
    expect(me.verifiedAt).toBeInstanceOf(Date);
  });

  it('requireSession_sendsAPageToTheSignIn', async () => {
    state.cookie = null;
    // A page is redirected, never answered with a refusal of JSON.
    await expect(requireSession(contextFor(null))).rejects.toMatchObject({ redirectedTo: '/anmeldung' });
    state.cookie = `${COOKIE}=${TOKEN}`;
    const me = await requireSession(signedInAs('observer'));
    expect(me.role).toBe('observer');
  });

  it('requireFresh_needsARoleThatMayChange', async () => {
    for (const role of ['technician', 'observer']) {
      const error = await requireFresh(signedInAs(role)).then(() => null, (caught: unknown) => caught as Refused);
      expect(error).toBeInstanceOf(Refused);
      expect(error!.status).toBe(403);
      expect(error!.message).toContain('Eigentümer oder Admin');
    }
    // The roles that may change pass with a fresh assertion.
    await expect(requireFresh(signedInAs('owner'))).resolves.toMatchObject({ role: 'owner' });
    await expect(requireFresh(signedInAs('admin'))).resolves.toMatchObject({ role: 'admin' });
  });

  it('requireFresh_needsAnAssertionWithinFiveMinutes', async () => {
    const stale = async (verifiedAt: Date | null) => {
      const error = await requireFresh(signedInAs('owner', verifiedAt)).then(() => null, (caught: unknown) => caught as Refused);
      expect(error).toBeInstanceOf(Refused);
      expect([error!.status, error!.message, error!.code]).toEqual([403, NEEDS_CONFIRMATION, CONFIRMATION_REQUIRED]);
    };
    // Never confirmed, or confirmed too long ago: the page has to ask for the key again. A second
    // of margin keeps the border from depending on the moment the assertion runs.
    await stale(null);
    await stale(new Date(Date.now() - FRESH_MS - 1_000));
    // The last minute of the five still counts.
    await expect(requireFresh(signedInAs('owner', new Date(Date.now() - FRESH_MS + 60_000)))).resolves.toMatchObject({ role: 'owner' });
  });

  it('requireFresh_refusesASessionThatRanOutOfTime', async () => {
    // The idle time ended the session: the guard refuses it like a missing one, before any role.
    const idle = contextFor({
      person: { name: 'Person', role: 'owner', state: 'active' },
      verified_at: new Date(),
      last_seen_at: new Date(Date.now() - 31 * 60_000),
    });
    await expect(requireFresh(idle)).rejects.toBeInstanceOf(Refused);
  });
});

// The cookie of a session travels with the rules of the host prefix; the guard reads it back here
// the same way a request of the browser carries it.
describe('cookie of the guard', () => {
  it('readsWhatTheSessionCookieWrote', () => {
    const header = sessionCookie(TOKEN);
    expect(header.startsWith(`${COOKIE}=${TOKEN};`)).toBe(true);
    state.cookie = header.split(';').slice(0, 1).join(';');
    expect(state.cookie).toBe(`${COOKIE}=${TOKEN}`);
  });
});
