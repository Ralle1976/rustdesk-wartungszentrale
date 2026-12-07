import type { Pool } from 'pg';
import type { Zone } from '../../lib/zones';

export type Connection = {
  rustdeskId: string;
  deviceUuid: string;
  connId: string;
  zone: Zone;
  sessionNo: number;
  startedAt: Date | null;
  endedAt: Date | null;
  durationSeconds: number | null;
  // true with an end; false without an end after 24 hours or without a beginning; null while still open.
  complete: boolean | null;
};

// A page of connections. hasMore says whether a next page exists.
export type ConnectionPage = { rows: Connection[]; page: number; limit: number; hasMore: boolean };
export type ConnectionFilter = { rustdeskId?: string; page?: number; limit?: number };

// connection list reads in pages, so that the connections of years do not arrive at once.
export const CONNECTIONS_PER_PAGE = 100;
export const CONNECTIONS_MAX_PER_PAGE = 1000;

type Row = {
  rustdesk_id: string;
  device_uuid: string;
  conn_id: string;
  zone: string;
  sitzung_nr: string;
  begonnen_am: Date | null;
  beendet_am: Date | null;
  dauer_sekunden: string | null;
  vollstaendig: boolean | null;
};

const toConnection = (row: Row): Connection => ({
  rustdeskId: row.rustdesk_id,
  deviceUuid: row.device_uuid,
  connId: row.conn_id,
  zone: row.zone as Zone,
  sessionNo: Number(row.sitzung_nr),
  startedAt: row.begonnen_am,
  endedAt: row.beendet_am,
  durationSeconds: row.dauer_sekunden === null ? null : Number(row.dauer_sekunden),
  complete: row.vollstaendig,
});

// A page number or a limit: a whole number of 1 or more, the default when left out.
const pageNumber = (value: number | undefined, fallback: number, name: 'page' | 'limit'): number => {
  if (value === undefined) return fallback;
  if (!Number.isInteger(value) || value < 1) throw new RangeError(`${name} must be a whole number of 1 or more`);
  return value;
};

// Reads the view verbindung over the ledger; the ledger stays the only source of connections.
// The order is complete, so that a page shows the same rows when it is read again.
export async function listConnections(pool: Pool, filter: ConnectionFilter = {}): Promise<ConnectionPage> {
  const limit = Math.min(pageNumber(filter.limit, CONNECTIONS_PER_PAGE, 'limit'), CONNECTIONS_MAX_PER_PAGE);
  const page = pageNumber(filter.page, 1, 'page');
  const { rows } = await pool.query<Row>(
    `SELECT rustdesk_id, device_uuid, conn_id, zone, sitzung_nr, begonnen_am, beendet_am, dauer_sekunden, vollstaendig
     FROM public.verbindung
     WHERE ($1::text IS NULL OR rustdesk_id = $1)
     ORDER BY begonnen_am NULLS LAST, rustdesk_id, device_uuid, conn_id, zone, sitzung_nr
     LIMIT $2 OFFSET $3`,
    [filter.rustdeskId ?? null, limit + 1, (page - 1) * limit],
  );
  // One row more than the limit was read: it says whether a next page exists.
  const hasMore = rows.length > limit;
  return { rows: rows.slice(0, limit).map(toConnection), page, limit, hasMore };
}
