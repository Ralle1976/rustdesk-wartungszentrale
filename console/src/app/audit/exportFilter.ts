import { formatDay } from '../../lib/pageTime';
import { zoneLabel } from '../../lib/zones';

// The filter a session export was read with, in the words of the sessions page: the device, the zone and the days
// in the zone of the pages. An export is a proof to hand on, so the entry of it has to say what the file holds.

const text = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null);

// The days of the period. Its end is the first instant after the last day, so that day is the day of the instant
// before. A period of one day names it once; a bound that is no date names nothing.
function period(from: unknown, to: unknown): string | null {
  const first = typeof from === 'string' ? formatDay(from) : null;
  const last = typeof to === 'string' ? formatDay(new Date(new Date(to).getTime() - 1)) : null;
  if (first && last) return first === last ? first : `${first} bis ${last}`;
  if (first) return `ab ${first}`;
  return last ? `bis ${last}` : null;
}

// Parts of the detail line of the entry, empty where the export ran without the filter.
export function sessionExportFilter(value: unknown): (string | null)[] {
  const filter = typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
  const device = text(filter.device);
  const zone = text(filter.zone);
  return [device ? `Gerät ${device}` : null, zone ? `Zone ${zoneLabel(zone)}` : null, period(filter.from, filter.to)];
}
