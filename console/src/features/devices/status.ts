export type OnlineStatus = 'online' | 'offline' | 'silent';

const MINUTE = 60_000;

// Online while the last heartbeat is at most two minutes old, silent when it is more than a day old
// (design, section 10). Computed when a list is read and never stored.
export function onlineStatus(lastSeenAt: Date | null, now: Date = new Date()): OnlineStatus {
  if (!lastSeenAt) return 'silent';
  const age = now.getTime() - lastSeenAt.getTime();
  if (age <= 2 * MINUTE) return 'online';
  return age > 24 * 60 * MINUTE ? 'silent' : 'offline';
}
