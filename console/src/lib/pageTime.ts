// The zone of every time a page of the console shows. It is fixed, so that the server and the browser render the
// same text for one entry, whatever zone the browser of the reader or the server is in, and so that a day a reader
// picks in a filter is the day the query asks for. The exports carry the instant in UTC; the pages name the zone.

export const DISPLAY_ZONE = 'Europe/Berlin';

// How the pages name the zone where they show times of both: Middle European Time, Middle European Summer Time.
// A single time names the one zone it lies in (displayZoneLabel).
export const DISPLAY_ZONE_LABEL = 'MEZ/MESZ';

const wallFormat = new Intl.DateTimeFormat('en-US', {
  timeZone: DISPLAY_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

const timeStamp = new Intl.DateTimeFormat('de-DE', {
  timeZone: DISPLAY_ZONE,
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

// 03.12.2026, 02:52:58. Four digits for the year: a record that stays cannot tell 2026 from 2126 with two.
export function formatPageTime(iso: string): string {
  return timeStamp.format(new Date(iso));
}

const minuteStamp = new Intl.DateTimeFormat('de-DE', {
  timeZone: DISPLAY_ZONE,
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

const zoneStamp = new Intl.DateTimeFormat('de-DE', { timeZone: DISPLAY_ZONE, timeZoneName: 'short' });

// MEZ in winter, MESZ in summer: the one zone an instant lies in. "MEZ/MESZ" would name both.
export function displayZoneLabel(iso: string): string {
  const name = zoneStamp.formatToParts(new Date(iso)).find((part) => part.type === 'timeZoneName');
  return name?.value ?? DISPLAY_ZONE_LABEL;
}

// 03.12.2026, 02:52. A time to read and not to compare to the second: when a device was last seen, when a person
// was added.
export function formatMinute(iso: string): string {
  return minuteStamp.format(new Date(iso));
}

// A date the reader picked in a date field (2026-12-03) in the order it is read: 03.12.2026.
export function formatDateInput(raw: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw.trim());
  return match ? `${match[3]}.${match[2]}.${match[1]}` : raw;
}

const dayStamp = new Intl.DateTimeFormat('de-DE', { timeZone: DISPLAY_ZONE, day: '2-digit', month: '2-digit', year: 'numeric' });

// 03.12.2026: the calendar day an instant lies in, in the zone. A text that is no instant names no day.
export function formatDay(instant: Date | string): string | null {
  const date = typeof instant === 'string' ? new Date(instant) : instant;
  return Number.isNaN(date.getTime()) ? null : dayStamp.format(date);
}

// The wall clock of the zone at an instant. `utc` is that reading as a UTC figure: it differs from the instant by
// exactly the offset of the zone, which is how the offset is read without a table of it.
type WallClock = { year: number; month: number; day: number; utc: number };

function wallClock(instant: Date): WallClock {
  const parts = wallFormat.formatToParts(instant);
  const read = (type: string): number => Number(parts.find((part) => part.type === type)?.value);
  const year = read('year');
  const month = read('month');
  const day = read('day');
  return {
    year,
    month,
    day,
    utc: Date.UTC(year, month - 1, day, read('hour'), read('minute'), read('second')),
  };
}

// The instant of a wall-clock time of the zone, or null for a time the zone does not have: a date the calendar
// lacks, or the hour of the night the summer time begins. Of an hour that comes twice it is the later one. The
// offset changes twice a year, so it is read at a first guess and the guess corrected with it; one correction is
// the most a real time takes.
export function instantInDisplayZone(
  year: number,
  month: number,
  day: number,
  hour = 0,
  minute = 0,
  second = 0,
): Date | null {
  const wanted = Date.UTC(year, month - 1, day, hour, minute, second);
  let instant = new Date(wanted);
  for (let round = 0; round < 3; round += 1) {
    const shown = wallClock(instant);
    if (shown.utc === wanted) {
      return shown.year === year && shown.month === month && shown.day === day ? instant : null;
    }
    instant = new Date(wanted + (wanted - shown.utc));
  }
  return null;
}

// A calendar day of the zone: its first instant and the first instant after it. Null for a date the calendar lacks.
export function displayDay(year: number, month: number, day: number): { start: Date; end: Date } | null {
  const start = instantInDisplayZone(year, month, day);
  if (!start) return null;
  const shown = wallClock(start);
  const tomorrow = new Date(Date.UTC(shown.year, shown.month - 1, shown.day + 1));
  const end = instantInDisplayZone(tomorrow.getUTCFullYear(), tomorrow.getUTCMonth() + 1, tomorrow.getUTCDate());
  return end ? { start, end } : null;
}

