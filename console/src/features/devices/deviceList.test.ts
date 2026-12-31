import { describe, expect, it } from 'vitest';
import type { AdminDeviceRow } from '../admin/devices';
import { EMPTY_DEVICE_FILTER, matchesDeviceFilter, statusWord, type DeviceFilter } from './deviceList';

// A device of the list, with the fields a filter may read.
const device = (other: Partial<AdminDeviceRow> = {}): AdminDeviceRow => ({
  id: 'd-1',
  rustdeskId: '234567890',
  deviceUuid: 'MDAwMDAwMDAtMDAwMC00MDAwLTgwMDAtMDAwMDAwMDAwMDAy',
  zone: 'kunden',
  state: 'active',
  onlineStatus: 'online',
  tenantId: 't-1',
  tenantName: 'Musterbau GmbH',
  tenantKind: 'customer',
  hostname: 'BERLIN-CAD-01',
  os: 'Windows 11',
  cpu: 'AMD Ryzen 7',
  memory: '32 GB',
  username: 'a.beispiel',
  clientVersion: '1.5.3',
  firstSeenAt: '2026-12-01T08:00:00.000Z',
  lastSeenAt: '2026-12-10T08:00:00.000Z',
  addressTagLast: '0123456789abcdef',
  addressChanged: false,
  groupId: null,
  groupName: null,
  managementMode: 'oss_only',
  alias: null,
  notes: null,
  ...other,
});

const filter = (other: Partial<DeviceFilter> = {}): DeviceFilter => ({ ...EMPTY_DEVICE_FILTER, ...other });

describe('the filter of the device list', () => {
  it('deviceFilter_takesEveryDeviceWithoutAFilter', () => {
    expect(matchesDeviceFilter(device(), filter())).toBe(true);
    expect(matchesDeviceFilter(device({ state: 'pending', tenantName: null }), filter())).toBe(true);
  });

  it('deviceFilter_readsEveryFieldARowShowsInAnyCase', () => {
    for (const search of ['berlin', '234567890', 'musterbau', 'windows', 'a.beispiel', 'kunden', 'MDAwMDAw']) {
      expect(matchesDeviceFilter(device(), filter({ search }))).toBe(true);
    }
    expect(matchesDeviceFilter(device(), filter({ search: '  BERLIN  ' }))).toBe(true);
    expect(matchesDeviceFilter(device(), filter({ search: 'laptop' }))).toBe(false);
  });

  it('deviceFilter_separatesTheZonesAndTheStatesThePillShows', () => {
    expect(matchesDeviceFilter(device({ zone: 'intern' }), filter({ zone: 'kunden' }))).toBe(false);
    expect(matchesDeviceFilter(device({ zone: 'intern' }), filter({ zone: 'intern' }))).toBe(true);
    // Online and offline are states of a released device only; a waiting one is neither.
    expect(matchesDeviceFilter(device({ state: 'pending' }), filter({ status: 'online' }))).toBe(false);
    expect(matchesDeviceFilter(device({ state: 'pending' }), filter({ status: 'pending' }))).toBe(true);
    expect(matchesDeviceFilter(device({ onlineStatus: 'silent' }), filter({ status: 'offline' }))).toBe(true);
    expect(matchesDeviceFilter(device({ onlineStatus: 'offline' }), filter({ status: 'online' }))).toBe(false);
    expect(matchesDeviceFilter(device({ state: 'disabled', onlineStatus: 'offline' }), filter({ status: 'disabled' }))).toBe(true);
  });

  it('deviceFilter_combinesTheThreeNarrowings', () => {
    const candidate = device({ zone: 'kunden', state: 'active', onlineStatus: 'offline' });
    expect(matchesDeviceFilter(candidate, filter({ search: 'berlin', zone: 'kunden', status: 'offline' }))).toBe(true);
    expect(matchesDeviceFilter(candidate, filter({ search: 'berlin', zone: 'intern', status: 'offline' }))).toBe(false);
    expect(matchesDeviceFilter(candidate, filter({ search: 'berlin', zone: 'kunden', status: 'online' }))).toBe(false);
  });

  it('deviceFilter_filtersByTenantIdAndGroupIdWithoutConflatingThem', () => {
    const customerGrouped = device({ tenantId: 't-1', tenantKind: 'customer', groupId: 'g-1' });
    const customerOtherGroup = device({ tenantId: 't-1', tenantKind: 'customer', groupId: 'g-2' });
    const internalUngrouped = device({ zone: 'intern', tenantId: 't-int', tenantKind: 'internal', groupId: null });
    const internalGrouped = device({ zone: 'intern', tenantId: 't-int', tenantKind: 'internal', groupId: 'g-int' });

    expect(matchesDeviceFilter(customerGrouped, filter({ tenantId: 't-1' }))).toBe(true);
    expect(matchesDeviceFilter(customerGrouped, filter({ tenantId: 't-2' }))).toBe(false);
    expect(matchesDeviceFilter(customerGrouped, filter({ tenantId: 't-1', groupId: 'g-1' }))).toBe(true);
    expect(matchesDeviceFilter(customerOtherGroup, filter({ tenantId: 't-1', groupId: 'g-1' }))).toBe(false);
    expect(matchesDeviceFilter(internalUngrouped, filter({ groupId: '__internal__' }))).toBe(true);
    expect(matchesDeviceFilter(internalGrouped, filter({ groupId: '__internal__' }))).toBe(false);
    expect(matchesDeviceFilter(customerGrouped, filter({ groupId: '__internal__' }))).toBe(false);
  });
});

describe('the state of a device in one word', () => {
  it('statusWord_namesTheStateOfThePillWithoutItsSymbol', () => {
    expect(statusWord(device({ state: 'pending' }))).toBe('wartend');
    expect(statusWord(device({ state: 'disabled' }))).toBe('gesperrt');
    expect(statusWord(device({ state: 'active', onlineStatus: 'online' }))).toBe('online');
    expect(statusWord(device({ state: 'active', onlineStatus: 'offline' }))).toBe('offline');
    expect(statusWord(device({ state: 'active', onlineStatus: 'silent' }))).toBe('inaktiv');
  });
});
