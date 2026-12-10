'use client';
import type { DeviceStatusFilter, DeviceZoneFilter } from '../../features/devices/deviceList';
import { STATUS_FILTERS, ZONE_FILTERS } from './devices-labels';

type Props = {
  search: string;
  onSearchChange: (value: string) => void;
  zoneFilter: DeviceZoneFilter;
  onZoneChange: (value: DeviceZoneFilter) => void;
  statusFilter: DeviceStatusFilter;
  onStatusChange: (value: DeviceStatusFilter) => void;
};

// The search and the two filters of the table, in one piece so that the panel keeps to its orchestration.
// The words and the values are the ones of before; the bar holds no state of its own.
export function DevicesFilterBar({ search, onSearchChange, zoneFilter, onZoneChange, statusFilter, onStatusChange }: Props) {
  return (
    <div className="filter-bar">
      <label>
        Suche
        <input
          type="search"
          placeholder="Hostname, RustDesk-ID, OS, Mandant…"
          value={search}
          onChange={(e) => onSearchChange(e.target.value)}
        />
      </label>
      <label>
        Zone
        <select value={zoneFilter} onChange={(e) => onZoneChange(e.target.value as DeviceZoneFilter)}>
          {ZONE_FILTERS.map((zone) => (
            <option key={zone.value} value={zone.value}>{zone.label}</option>
          ))}
        </select>
      </label>
      <label>
        Status
        <select value={statusFilter} onChange={(e) => onStatusChange(e.target.value as DeviceStatusFilter)}>
          {STATUS_FILTERS.map((status) => (
            <option key={status.value} value={status.value}>{status.label}</option>
          ))}
        </select>
      </label>
    </div>
  );
}
