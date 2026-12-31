import type { AdminDeviceRow } from '../admin/devices';

// The rule of the device list and its export: the filter both read, and the words both write. One source, so that
// a file never holds other rows and other words than the list it belongs to.
export type DeviceStatusFilter = 'all' | 'online' | 'pending' | 'offline' | 'disabled';
export type DeviceZoneFilter = 'all' | 'kunden' | 'intern';
export type DeviceFilter = {
  search: string;
  zone: DeviceZoneFilter;
  status: DeviceStatusFilter;
  tenantId?: string | null;
  groupId?: string | null;
};

export const EMPTY_DEVICE_FILTER: DeviceFilter = { search: '', zone: 'all', status: 'all' };

// The zone in the words of the device list, on the page and in the file.
export function deviceZoneLabel(zone: string): string {
  return zone === 'intern' ? 'Interne Zone' : 'Kunden-Zone';
}

// The filter offers the states the status pill shows (devices-labels, statusBadge), so nobody looks for a state
// without a word.
export function matchesStatus(
  device: Pick<AdminDeviceRow, 'state' | 'onlineStatus'>,
  filter: DeviceStatusFilter,
): boolean {
  if (filter === 'pending') return device.state === 'pending';
  if (filter === 'disabled') return device.state === 'disabled';
  if (filter === 'online') return device.state === 'active' && device.onlineStatus === 'online';
  if (filter === 'offline') return device.state === 'active' && device.onlineStatus !== 'online';
  return true;
}

// The fields the search reads: everything a row shows, so that a found word is a word on screen.
const SEARCH_FIELDS: readonly (keyof AdminDeviceRow)[] = [
  'hostname',
  'rustdeskId',
  'tenantName',
  'os',
  'username',
  'zone',
  'deviceUuid',
];

export function matchesDeviceFilter(device: AdminDeviceRow, filter: DeviceFilter): boolean {
  if (filter.zone !== 'all' && device.zone !== filter.zone) return false;
  if (!matchesStatus(device, filter.status)) return false;
  if (filter.tenantId && device.tenantId !== filter.tenantId) return false;
  if (filter.groupId === '__internal__') {
    if (device.tenantKind !== 'internal' || device.groupId !== null) return false;
  } else if (filter.groupId && device.groupId !== filter.groupId) {
    return false;
  }
  const q = filter.search.trim().toLowerCase();
  if (q === '') return true;
  const hay = SEARCH_FIELDS.map((field) => device[field]).filter(Boolean).join(' ').toLowerCase();
  return hay.includes(q);
}

// The state of a device in one word, for a file a spreadsheet sorts: the pill of the list carries symbols and the
// words of the page, which belong on screen and not into a cell.
export function statusWord(device: Pick<AdminDeviceRow, 'state' | 'onlineStatus'>): string {
  if (device.state === 'pending') return 'wartend';
  if (device.state === 'disabled') return 'gesperrt';
  if (device.onlineStatus === 'online') return 'online';
  if (device.onlineStatus === 'offline') return 'offline';
  return 'inaktiv';
}
