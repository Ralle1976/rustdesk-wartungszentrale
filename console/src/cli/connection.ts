import type { Pool } from 'pg';
import { listConnections } from '../features/devices/connections';
import { table } from './table';

const time = (value: Date | null): string => (value ? value.toISOString() : '–');
// complete is null while a connection is still open.
const complete = (value: boolean | null): string => (value === null ? 'noch offen' : value ? 'ja' : 'nein');
// Between brackets: an ID is copied whole, and nothing before or after belongs to it.
const id = (value: string): string => `[${value}]`;

// One page of connections. Without --device: all devices; the last line says which page this is and whether another follows.
export async function connectionList(pool: Pool, filter: { rustdeskId: string; limit: number; page: number }): Promise<string> {
  const { rows, page, limit, hasMore } = await listConnections(pool, { ...filter, rustdeskId: filter.rustdeskId || undefined });
  const list = table(
    ['Zone', 'RustDesk-ID', 'UUID', 'Verb.-Nr.', 'begonnen', 'beendet', 'Dauer (s)', 'vollständig'],
    rows.map((row) => [
      row.zone,
      id(row.rustdeskId),
      id(row.deviceUuid.slice(0, 12)),
      String(row.sessionNo),
      time(row.startedAt),
      time(row.endedAt),
      row.durationSeconds === null ? '–' : String(row.durationSeconds),
      complete(row.complete),
    ]),
  );
  const count = `${rows.length} Zeile${rows.length === 1 ? '' : 'n'}`;
  return `${list}\nSeite ${page}, ${count}, Limit ${limit}${hasMore ? `, weitere mit --page ${page + 1}` : ''}`;
}
