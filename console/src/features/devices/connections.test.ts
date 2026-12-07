import { describe, expect, it } from 'vitest';
import type { Pool } from 'pg';
import { CONNECTIONS_MAX_PER_PAGE, CONNECTIONS_PER_PAGE, listConnections } from './connections';

const fakePool = (rows: Record<string, unknown>[]) =>
  ({
    query: async () => ({ rows }),
  }) as unknown as Pool;

describe('listConnections', () => {
  it('listConnections_usesDefaultAndMaxLimits', async () => {
    const empty = await listConnections(fakePool([]));
    expect(empty).toEqual({ rows: [], page: 1, limit: CONNECTIONS_PER_PAGE, hasMore: false });

    const capped = await listConnections(fakePool([]), { limit: CONNECTIONS_MAX_PER_PAGE + 500, page: 2 });
    expect(capped).toEqual({ rows: [], page: 2, limit: CONNECTIONS_MAX_PER_PAGE, hasMore: false });
  });

  it('listConnections_mapsRowsAndDetectsHasMore', async () => {
    const started = new Date('2026-11-25T12:00:00.000Z');
    const ended = new Date('2026-11-25T12:01:00.000Z');
    const row = (connId: string) => ({
      rustdesk_id: '234567890',
      device_uuid: 'uuid-1',
      conn_id: connId,
      zone: 'kunden',
      sitzung_nr: '1',
      begonnen_am: started,
      beendet_am: ended,
      dauer_sekunden: '60',
      vollstaendig: true,
    });
    const page = await listConnections(fakePool([row('1'), row('2'), row('3')]), { limit: 2, page: 1 });
    expect(page.hasMore).toBe(true);
    expect(page.rows).toHaveLength(2);
    expect(page.rows[0]).toEqual({
      rustdeskId: '234567890',
      deviceUuid: 'uuid-1',
      connId: '1',
      zone: 'kunden',
      sessionNo: 1,
      startedAt: started,
      endedAt: ended,
      durationSeconds: 60,
      complete: true,
    });
  });

  it('listConnections_refusesInvalidPageOrLimit', async () => {
    for (const bad of [{ limit: 0 }, { limit: -1 }, { limit: 1.5 }, { page: 0 }, { page: -2 }, { page: 1.5 }]) {
      await expect(listConnections(fakePool([]), bad)).rejects.toThrow(RangeError);
    }
  });
});
