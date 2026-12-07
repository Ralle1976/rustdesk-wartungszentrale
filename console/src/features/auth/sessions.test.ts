import { describe, expect, it } from 'vitest';
import { COOKIE, FLOW_COOKIE, IDLE_MS, MAX_MS, cookieHeader, cookieValue, isFresh, sessionIsLive } from './sessions';

const NOW = new Date('2026-11-26T10:00:00.000Z');
const minutes = (count: number): Date => new Date(NOW.getTime() + count * 60_000);

describe('session rules', () => {
  it('cookieHeader_keepsToTheRulesOfTheHostPrefix', () => {
    // __Host- asks for Secure, no Domain and the path /. HttpOnly: no script reads it. Strict: it travels on no request of another site.
    expect(cookieHeader('__Host-wartung', 'abc', 43200)).toBe('__Host-wartung=abc; Path=/; Max-Age=43200; Secure; HttpOnly; SameSite=Strict');
    // Max-Age 0 deletes the cookie.
    expect(cookieHeader('__Host-wartung', '', 0)).toContain('Max-Age=0');
    expect(COOKIE).toMatch(/^__Host-/);
    expect(FLOW_COOKIE).toMatch(/^__Host-/);
  });

  it('cookieValue_readsTheCookieOfTheRequest', () => {
    expect(cookieValue('a=1; __Host-wartung=abc; b=2', '__Host-wartung')).toBe('abc');
    expect(cookieValue('a=1; b=2', '__Host-wartung')).toBeNull();
    expect(cookieValue(null, '__Host-wartung')).toBeNull();
    // Another cookie whose name begins the same is another cookie.
    expect(cookieValue('__Host-wartung-ablauf=x', '__Host-wartung')).toBeNull();
  });

  it('sessionIsLive_needsAnOpenRecentSessionUnderTwelveHours', () => {
    const row = { created_at: NOW, last_seen_at: NOW, ended_at: null };
    expect(sessionIsLive(row, minutes(30))).toBe(true);
    expect(sessionIsLive(row, minutes(31))).toBe(false);
    // Active until the last minute: the age ends the session, not the inactivity.
    expect(sessionIsLive({ ...row, last_seen_at: minutes(720) }, minutes(720))).toBe(true);
    expect(sessionIsLive({ ...row, last_seen_at: minutes(721) }, minutes(721))).toBe(false);
    expect(sessionIsLive({ ...row, ended_at: NOW }, NOW)).toBe(false);
    expect([IDLE_MS, MAX_MS]).toEqual([30 * 60_000, 12 * 3_600_000]);
  });

  it('isFresh_countsFiveMinutes', () => {
    expect(isFresh(NOW, minutes(5))).toBe(true);
    expect(isFresh(NOW, minutes(6))).toBe(false);
    expect(isFresh(null, NOW)).toBe(false);
  });
});
