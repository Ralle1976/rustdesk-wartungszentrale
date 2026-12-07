import { describe, expect, it } from 'vitest';
import { CHALLENGE_MS, Challenges } from './challenges';

describe('Challenges', () => {
  it('put_andTake_handsOutTheChallengeOnce', () => {
    const store = new Challenges();
    const flow = store.put({ kind: 'login', personId: null, invitationId: null, recoveryCodeId: null }, 'herausforderung');
    expect(flow.id).toMatch(/^[0-9a-f]{32}$/);
    expect(store.take(flow.id)).toEqual({
      kind: 'login', challenge: 'herausforderung', personId: null, invitationId: null, recoveryCodeId: null,
    });
    // A second request with the same id finds nothing: the challenge cannot be played back.
    expect(store.take(flow.id)).toBeNull();
    expect(store.take('unbekannt')).toBeNull();
  });

  it('take_refusesAnExpiredFlow', () => {
    let now = 1_000_000;
    const store = new Challenges(() => now);
    const flow = store.put({ kind: 'invite', personId: 'p', invitationId: 'i', recoveryCodeId: null }, 'x');
    now += CHALLENGE_MS + 1;
    expect(store.take(flow.id)).toBeNull();
  });

  it('sweep_forgetsWhatExpiredAndKeepsTheRest', () => {
    let now = 0;
    const store = new Challenges(() => now);
    const old = store.put({ kind: 'login', personId: null, invitationId: null, recoveryCodeId: null }, 'alt');
    now += CHALLENGE_MS;
    store.sweep();
    expect(store.take(old.id)).toBeNull();
    const fresh = store.put({ kind: 'login', personId: null, invitationId: null, recoveryCodeId: null }, 'neu');
    expect(store.take(fresh.id)?.challenge).toBe('neu');
  });

  it('put_makesANewIdForEveryFlow', () => {
    const store = new Challenges();
    const flow = { kind: 'login', personId: null, invitationId: null, recoveryCodeId: null } as const;
    expect(store.put(flow, 'a').id).not.toBe(store.put(flow, 'a').id);
  });
});
