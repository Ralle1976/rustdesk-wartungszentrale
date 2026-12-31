'use client';
import type { AdminTenantRow } from '../../features/admin/devices';
import type { DeviceStatusFilter } from '../../features/devices/deviceList';

type Props = {
  search: string;
  onSearchChange: (value: string) => void;
  tenantFilter: string;
  onTenantChange: (value: string) => void;
  tenants: AdminTenantRow[];
  statusFilter: DeviceStatusFilter;
  onStatusChange: (value: DeviceStatusFilter) => void;
};

// Die Filter-Leiste der Geräte-Seite: Suche, Mandant und Status nebeneinander. Die Worte stehen hier, die Werte
// führt das Panel.
export function DevicesToolbar({ search, onSearchChange, tenantFilter, onTenantChange, tenants, statusFilter, onStatusChange }: Props) {
  return (
    <div className="device-toolbar">
      <label>
        Suche
        <input
          type="search"
          placeholder="Hostname, RustDesk-ID, Alias oder Benutzer suchen…"
          value={search}
          onChange={(e) => onSearchChange(e.target.value)}
        />
      </label>
      <label>
        Mandant
        <select value={tenantFilter} onChange={(e) => onTenantChange(e.target.value)}>
          <option value="">Alle Mandanten</option>
          {tenants.map((tenant) => (
            <option key={tenant.id} value={tenant.id}>{tenant.name}</option>
          ))}
        </select>
      </label>
      <label>
        Schnellfilter
        <select value={statusFilter} onChange={(e) => onStatusChange(e.target.value as DeviceStatusFilter)}>
          <option value="all">Alle</option>
          <option value="online">Online</option>
          <option value="offline">Offline</option>
          <option value="pending">Wartend</option>
        </select>
      </label>
    </div>
  );
}
