import { Refused } from '../auth/route';
import { DISPLAY_ZONE_LABEL, displayDay, instantInDisplayZone } from '../../lib/pageTime';

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
const DAY_TIME = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/;
const ZONED_TIME = /^(\d{4})-(\d{2})-(\d{2})T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/;

// The period of a filter of the audit log. `from` is the first instant in, `before` the first instant out, `upTo`
// the last instant in.
export type Period = { from: Date | null; before: Date | null; upTo: Date | null };

// A bound as it was read: the instant it names and, for a day, the first instant after the day.
type Bound = { instant: Date; end: Date | null };

// The instant a bound names, or null where none was given. The list reads the times in the zone of the pages, so a
// day (2026-12-03) is asked for and answered in that zone: its first second, as a whole day. A time without a zone
// is read in that zone as well. Any other form is refused, for a bound dropped silently would hand out more than
// was asked for.
function readBound(raw: string | undefined, name: string): Bound | null {
  const value = raw?.trim() ?? '';
  if (value === '') return null;
  const day = DAY.exec(value);
  const time = DAY_TIME.exec(value);
  const zoned = ZONED_TIME.exec(value);
  const wholeDay = day ? displayDay(Number(day[1]), Number(day[2]), Number(day[3])) : null;
  const instant =
    wholeDay
      ? wholeDay.start
      : time
        ? instantInDisplayZone(Number(time[1]), Number(time[2]), Number(time[3]), Number(time[4]), Number(time[5]), Number(time[6] ?? 0))
        : zoned && displayDay(Number(zoned[1]), Number(zoned[2]), Number(zoned[3]))
          ? new Date(value)
          : null;
  if (!instant || Number.isNaN(instant.getTime())) {
    throw new Refused(
      `${name} ist kein Datum: „${value.slice(0, 40)}“. Erwartet wird ein Tag (2026-12-03) oder eine Zeit ` +
        `(2026-12-03T10:00:00+01:00); eine Zeit ohne Zone gilt in ${DISPLAY_ZONE_LABEL}.`,
      400,
    );
  }
  return { instant, end: wholeDay ? wholeDay.end : null };
}

// "Bis" a day means the whole day. Its bound is the first instant after the day and not its last second: the
// database keeps microseconds, and they belong to the day too.
export function periodOf(filter: { from?: string; to?: string }): Period {
  const from = readBound(filter.from, 'Von');
  const to = readBound(filter.to, 'Bis');
  return { from: from?.instant ?? null, before: to?.end ?? null, upTo: to && to.end === null ? to.instant : null };
}

