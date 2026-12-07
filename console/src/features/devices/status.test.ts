import { describe, expect, it } from 'vitest';
import { onlineStatus } from './status';

const NOW = new Date('2026-11-25T12:00:00.000Z');
const seen = (millisecondsAgo: number) => new Date(NOW.getTime() - millisecondsAgo);

describe('onlineStatus', () => {
  it('onlineStatus_isOnlineForTwoMinutes', () => {
    expect(onlineStatus(seen(0), NOW)).toBe('online');
    expect(onlineStatus(seen(120_000), NOW)).toBe('online');
    expect(onlineStatus(seen(120_001), NOW)).toBe('offline');
  });

  it('onlineStatus_isSilentAfterADay', () => {
    expect(onlineStatus(seen(24 * 60 * 60_000), NOW)).toBe('offline');
    expect(onlineStatus(seen(24 * 60 * 60_000 + 1), NOW)).toBe('silent');
  });

  it('onlineStatus_isSilentWithoutAHeartbeat', () => {
    expect(onlineStatus(null, NOW)).toBe('silent');
  });
});
