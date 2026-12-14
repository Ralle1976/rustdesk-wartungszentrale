import type { Pool } from 'pg';
import { displayDay } from '../../lib/pageTime';
import { ZONES, type Zone } from '../../lib/zones';

// The remote-support sessions. They come from the view `verbindung`, which pairs the reports of the clients into one
// session each; the ledger stays the only source (migration 20261125140000_verbindung). The command line reads the
// same view from the beginning (connections.ts); this reader is for the page: the newest sessions first, with the
// figures of the whole list.

export type SessionRow = {
  rustdeskId: string;
  deviceUuid: string;
  connId: string;
  zone: Zone;
  sessionNo: number;
  startedAt: string | null;
  endedAt: string | null;
  durationSeconds: number | null;
  // true with an end; false without an end after a day or without a beginning; null while the session is still open.
  complete: boolean | null;
  hostname: string | null;
  tenantName: string | null;
};

export type SessionSummary = {
  total: number;
  open: number;
  incomplete: number;
  durationSeconds: number;
};

export type SessionPage = {
  rows: SessionRow[];
  page: number;
  limit: number;
  total: number;
  summary: SessionSummary;
};

export type SessionFilter = {
  rustdeskId?: string;
  zone?: Zone;
  // The UUID the client reports. The device is unique with ID, UUID and zone; the exact device link of wave 6
  // carries all three, so sessions of a device with the same ID in another zone stay out.
  deviceUuid?: string;
  // The first instant in and the first instant out: a session belongs to the period when it overlaps it.
  from?: Date | null;
  to?: Date | null;
  page?: number;
  limit?: number;
};

// The values the page and the route read from the address bar. They are the words of the form.
export type SessionFilterValues = { device: string; zone: string; uuid: string; from: string; to: string };

export const EMPTY_SESSION_FILTER: SessionFilterValues = { device: '', zone: '', uuid: '', from: '', to: '' };

export const SESSIONS_PER_PAGE = 25;
export const SESSIONS_MAX_PER_PAGE = 100;

// The state of a session in words. The page and the export read the same words from one place.
export function sessionStateWord(complete: boolean | null): string {
  if (complete === true) return 'beendet';
  if (complete === null) return 'noch offen';
  return 'ohne Ende';
}

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

// The first instant of a day of the zone of the pages and the first instant after it. A day the calendar does not
// have, and a text that is no day, name no bound: a bound that cannot be read does not narrow the list, so that a
// hand-written address shows the list instead of an error.
function dayBounds(raw: string): { start: Date; end: Date } | null {
  const match = DAY.exec(raw.trim());
  if (!match) return null;
  return displayDay(Number(match[1]), Number(match[2]), Number(match[3]));
}

// The filter of the page. The values come from the address bar, where they are not a form: what cannot be read is
// left out rather than refused.
export function parseSessionFilter(values: SessionFilterValues, page = 1): SessionFilter {
  const device = values.device.trim();
  const zone = ZONES.find((known) => known === values.zone.trim());
  const uuid = values.uuid.trim();
  const from = dayBounds(values.from);
  const to = dayBounds(values.to);
  return {
    rustdeskId: device === '' ? undefined : device,
    zone,
    deviceUuid: uuid === '' ? undefined : uuid,
    from: from?.start ?? null,
    to: to?.end ?? null,
    page: Number.isInteger(page) && page > 0 ? page : 1,
    limit: SESSIONS_PER_PAGE,
  };
}

// The values of the address bar as the form reads them. A name that stands for several values takes the first.
export function sessionFilterValues(params: Record<string, string | string[] | undefined>): SessionFilterValues {
  const one = (name: string): string => {
    const value = params[name];
    return (Array.isArray(value) ? value[0] : value ?? '').trim();
  };
  return { device: one('device'), zone: one('zone'), uuid: one('uuid'), from: one('from'), to: one('to') };
}

// The address of the audit log for exactly one device. The reader of the audit log names a device only with all
// three parts of the identity triple (ID, UUID and zone): the ID alone lists every device that carries the ID. Every
// link from a session or from a device to its entries brings all three.
export function auditDeviceLink(device: string, uuid: string, zone: string): string {
  return `/audit?${new URLSearchParams({ device, uuid, zone })}`;
}

type SessionRowRaw = {
  rustdesk_id: string;
  device_uuid: string;
  conn_id: string;
  zone: string;
  sitzung_nr: string;
  begonnen_am: Date | null;
  beendet_am: Date | null;
  dauer_sekunden: string | null;
  vollstaendig: boolean | null;
  hostname: string | null;
  mandant_name: string | null;
  gesamt: string;
  offen: string;
  unvollstaendig: string;
  dauer: string;
};

const toRow = (row: SessionRowRaw): SessionRow => ({
  rustdeskId: row.rustdesk_id,
  deviceUuid: row.device_uuid,
  connId: row.conn_id,
  zone: row.zone as Zone,
  sessionNo: Number(row.sitzung_nr),
  startedAt: row.begonnen_am ? row.begonnen_am.toISOString() : null,
  endedAt: row.beendet_am ? row.beendet_am.toISOString() : null,
  durationSeconds: row.dauer_sekunden === null ? null : Number(row.dauer_sekunden),
  complete: row.vollstaendig,
  hostname: row.hostname,
  tenantName: row.mandant_name,
});

// The figures of the whole list come with the rows: the window functions count over every row that matches, before
// the page takes its own part. One reading of the view, not two.
const COUNT_COLUMNS = `
       COUNT(*) OVER () AS gesamt,
       COUNT(*) FILTER (WHERE v.vollstaendig IS NULL) OVER () AS offen,
       COUNT(*) FILTER (WHERE v.vollstaendig = false) OVER () AS unvollstaendig,
       COALESCE(SUM(v.dauer_sekunden) OVER (), 0) AS dauer`;

// The device and its customer come with the session: a name is worth more to the reader than a number. The device is
// unique with its ID, its UUID and its zone, so the join never doubles a row.
const DEVICE_COLUMNS = `
       d.hostname,
       t.name AS mandant_name`;

export async function listSessions(pool: Pool, filter: SessionFilter = {}): Promise<SessionPage> {
  const limit = Math.min(Math.max(Math.trunc(filter.limit ?? SESSIONS_PER_PAGE), 1), SESSIONS_MAX_PER_PAGE);
  const page = Math.max(Math.trunc(filter.page ?? 1), 1);

  const clauses: string[] = [];
  const values: unknown[] = [];
  const push = (value: unknown): string => {
    values.push(value);
    return `$${values.length}`;
  };
  if (filter.rustdeskId) clauses.push(`v.rustdesk_id = ${push(filter.rustdeskId)}`);
  if (filter.zone) clauses.push(`v.zone = ${push(filter.zone)}`);
  if (filter.deviceUuid) clauses.push(`v.device_uuid = ${push(filter.deviceUuid)}`);
  if (filter.from || filter.to) {
    // A session belongs to the period when it runs in it: it began before the period ended and did not end before
    // it began. A session without a beginning has no place in a period. A bound that was not given is open on that
    // side, so that one day alone filters as it should.
    const from = push(filter.from ? filter.from.toISOString() : '-infinity');
    const to = push(filter.to ? filter.to.toISOString() : 'infinity');
    clauses.push(
      `v.begonnen_am IS NOT NULL AND v.begonnen_am < ${to} AND (v.beendet_am IS NULL OR v.beendet_am >= ${from})`,
    );
  }

  const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  const limitParam = `$${values.length + 1}`;
  const offsetParam = `$${values.length + 2}`;

  const { rows } = await pool.query<SessionRowRaw>(
    `SELECT v.rustdesk_id, v.device_uuid, v.conn_id, v.zone, v.sitzung_nr,
            v.begonnen_am, v.beendet_am, v.dauer_sekunden, v.vollstaendig,
            ${DEVICE_COLUMNS},
            ${COUNT_COLUMNS}
     FROM public.verbindung v
     LEFT JOIN public.device d
       ON d.rustdesk_id = v.rustdesk_id AND d.device_uuid = v.device_uuid AND d.zone = v.zone
     LEFT JOIN public.tenant t ON t.id = d.tenant_id
     ${where}
     ORDER BY v.begonnen_am DESC NULLS LAST, v.rustdesk_id, v.device_uuid, v.conn_id, v.zone, v.sitzung_nr
     LIMIT ${limitParam} OFFSET ${offsetParam}`,
    [...values, limit, (page - 1) * limit],
  );

  const first = rows[0];
  const total = first ? Number(first.gesamt) : 0;
  return {
    rows: rows.map(toRow),
    page,
    limit,
    total,
    summary: {
      total,
      open: first ? Number(first.offen) : 0,
      incomplete: first ? Number(first.unvollstaendig) : 0,
      durationSeconds: first ? Number(first.dauer) : 0,
    },
  };
}
