import type { SessionFilterValues } from '../../features/devices/sessions';
import { formatDateInput } from '../../lib/pageTime';

// The zone of a session, in the words of the page.
export function zoneLabel(zone: string): string {
  if (zone === 'kunden') return 'Kunden';
  if (zone === 'intern') return 'Intern';
  return zone;
}

// A duration in seconds, read as a person reads it: seconds below a minute, minutes below an hour, hours above.
export function humanDuration(seconds: number): string {
  if (seconds < 60) return `${seconds} Sek.`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} Min.`;
  return `${Math.floor(minutes / 60)} Std. ${minutes % 60} Min.`;
}

// The duration of a session. A session that is still open has no duration yet; one without an end has none either,
// and the state column says which of the two it is.
export function durationText(seconds: number | null, complete: boolean | null): string {
  if (seconds === null) return complete === null ? 'noch offen' : '—';
  return humanDuration(seconds);
}

// The state of a session: with an end, still open, or without an end after a day.
export function sessionState(complete: boolean | null): { label: string; tone: 'ok' | 'warn' | 'danger' } {
  if (complete === true) return { label: 'beendet', tone: 'ok' };
  if (complete === null) return { label: 'noch offen', tone: 'warn' };
  return { label: 'ohne Ende', tone: 'danger' };
}

// The filter that was applied, in words. The empty state names it, so that the reader sees why nothing is left.
export function describeSessionFilter(values: SessionFilterValues): { label: string; value: string }[] {
  const rows: { label: string; value: string }[] = [];
  const add = (label: string, value: string): void => {
    if (value.trim() !== '') rows.push({ label, value: value.trim() });
  };
  add('Gerät', values.device);
  if (values.zone.trim() !== '') rows.push({ label: 'Zone', value: zoneLabel(values.zone.trim()) });
  add('Von', values.from ? formatDateInput(values.from) : '');
  add('Bis', values.to ? formatDateInput(values.to) : '');
  return rows;
}
