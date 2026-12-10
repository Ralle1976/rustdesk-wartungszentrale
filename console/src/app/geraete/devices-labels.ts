import type { AdminDeviceRow } from '../../features/admin/devices';
import { deviceZoneLabel, type DeviceStatusFilter, type DeviceZoneFilter } from '../../features/devices/deviceList';

// The values are the zones as the devices carry them; the words are the ones the list shows.
export const ZONE_FILTERS: readonly { value: DeviceZoneFilter; label: string }[] = [
  { value: 'all', label: 'Alle Zonen' },
  { value: 'kunden', label: 'Kunden-Zone' },
  { value: 'intern', label: 'Interne Zone' },
];

export const STATUS_FILTERS: readonly { value: DeviceStatusFilter; label: string }[] = [
  { value: 'all', label: 'Alle Status' },
  { value: 'online', label: 'Online' },
  { value: 'pending', label: 'Wartend' },
  { value: 'offline', label: 'Offline / Inaktiv' },
  { value: 'disabled', label: 'Gesperrt' },
];

export function statusBadge(device: Pick<AdminDeviceRow, 'state' | 'onlineStatus'>): { className: string; label: string } {
  if (device.state === 'pending') return { className: 'pill pill-warn', label: '◐ Wartend' };
  if (device.state === 'disabled') return { className: 'pill pill-danger', label: '✕ Gesperrt' };
  if (device.onlineStatus === 'online') return { className: 'pill pill-ok', label: '● Online' };
  if (device.onlineStatus === 'offline') return { className: 'pill pill-neutral', label: '○ Offline' };
  return { className: 'pill pill-neutral', label: '◌ Inaktiv' };
}

// The step a row waits for: the words that name it, and below them what is due. Each line is whole, whatever the
// width of the column: a sentence that breaks by itself ends its first line on an article. Null when the device is
// released and nothing is due.
export type DeviceStep = { lead: string; todo: string };

export function nextStep(device: Pick<AdminDeviceRow, 'state'>, canManage: boolean): DeviceStep | null {
  if (device.state === 'pending') {
    return canManage
      ? { lead: 'Nächster Schritt:', todo: 'Mandanten zuordnen.' }
      : { lead: 'Wartet auf Zuordnung', todo: 'durch einen Admin.' };
  }
  if (device.state === 'disabled') {
    return canManage
      ? { lead: 'Nächster Schritt:', todo: 'Freigeben.' }
      : { lead: 'Wartet auf Freigabe', todo: 'durch einen Admin.' };
  }
  return null;
}

export function zoneLabel(zone: string): string {
  return deviceZoneLabel(zone);
}

// How a message names a device: the host name with the RustDesk-ID, or only the ID when no name arrived.
export function deviceName(device: Pick<AdminDeviceRow, 'hostname' | 'rustdeskId'>): string {
  return device.hostname ? `„${device.hostname}“ (${device.rustdeskId})` : device.rustdeskId;
}
