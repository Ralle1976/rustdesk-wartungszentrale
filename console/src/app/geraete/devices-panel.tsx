'use client';
import { useMemo, useState } from 'react';
import { postAdminAction } from '../../features/admin/clientAction';
import type { AdminDeviceRow, DevicesDashboardData } from '../../features/admin/devices';
import {
  matchesDeviceFilter,
  type DeviceStatusFilter,
  type DeviceZoneFilter,
} from '../../features/devices/deviceList';
import { BATCH_MAX } from '../../features/devices/assignRule';
import { useFocusWhenReady } from '../../components/focus-when-ready';
import { messageLine, type Message } from '../../components/message-line';
import { ScrollingTable } from '../../components/scrolling-table';
import { exportDevices } from './devices-actions';
import { STATUS_FILTERS, ZONE_FILTERS, deviceName } from './devices-labels';
import { DevicesBatchBar } from './devices-batch-bar';
import { DevicesHeader } from './devices-header';
import { DevicesRow, actionButtonId } from './devices-row';
import { DevicesTenantForm } from './devices-tenant-form';
import { useBatchRun } from './use-batch-run';

type Props = {
  initialData: DevicesDashboardData;
  canManage: boolean;
  // Decided on the server: read-only roles do not reach the remote control (docs/SSO_AND_ENTERPRISE_ADMIN.md).
  mayUseDesk: boolean;
  // Decided on the server as well: the inventory as a file is for the roles that may export (keyrule, mayExportAudit).
  canExport: boolean;
  // The display name of the signed-in person: the unknown-result hint names it in its audit search link.
  actorName: string;
};

export function DevicesPanel({ initialData, canManage, mayUseDesk, canExport, actorName }: Props) {
  const [data, setData] = useState<DevicesDashboardData>(initialData);
  const [search, setSearch] = useState('');
  const [zoneFilter, setZoneFilter] = useState<DeviceZoneFilter>('all');
  const [statusFilter, setStatusFilter] = useState<DeviceStatusFilter>('all');
  const [tenantSelections, setTenantSelections] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [listMessage, setListMessage] = useState<Message | null>(null);
  // The device whose lock is asked about; null while no question is open.
  const [confirming, setConfirming] = useState<string | null>(null);
  const [exporting, setExporting] = useState<'csv' | 'json' | null>(null);
  const [exportMessage, setExportMessage] = useState<Message | null>(null);

  // Reads the list again and hands the fresh rows back, so that the selection can follow the new state.
  const reload = async (): Promise<DevicesDashboardData | null> => {
    const res = await fetch('/api/admin/devices', { cache: 'no-store' });
    if (!res.ok) return null;
    const fresh = (await res.json()) as DevicesDashboardData;
    setData(fresh);
    return fresh;
  };

  // The Sammel-Freigabe (§3.1.6): its whole state machine lives in the hook beside the panel.
  const batch = useBatchRun({ actorName, reload, readDevices: () => data.devices, setListMessage });

  const filteredDevices = useMemo(() => {
    const current = { search, zone: zoneFilter, status: statusFilter };
    return data.devices.filter((device) => matchesDeviceFilter(device, current));
  }, [data.devices, search, zoneFilter, statusFilter]);

  const handleAssign = async (device: AdminDeviceRow): Promise<void> => {
    const tenantId = tenantSelections[device.id] ?? device.tenantId ?? '';
    if (!tenantId) {
      setListMessage({ kind: 'error', text: 'Bitte wählen Sie zuerst einen passenden Mandanten für diese Zone.' });
      return;
    }
    setListMessage(null);
    setBusyId(device.id);
    try {
      const res = await postAdminAction<{ ledgerSeq: string }>('/api/admin/devices', {
        action: 'assign', deviceId: device.id, tenantId,
      });
      await reload();
      setListMessage({
        kind: 'notice',
        text: `Gerät ${deviceName(device)} wurde zugeordnet und freigegeben (Protokoll-Eintrag #${res.ledgerSeq}).`,
      });
    } catch (err) {
      setListMessage({ kind: 'error', text: err instanceof Error ? err.message : 'Zuordnung fehlgeschlagen.' });
    } finally {
      setBusyId(null);
    }
  };

  // After a change of the state the focus goes back to the button of the row, whatever it is called now.
  const focusStateButton = useFocusWhenReady();

  const handleStateToggle = async (device: AdminDeviceRow, state: 'active' | 'disabled'): Promise<void> => {
    // The question is answered, or was never asked; it must not open again by itself when the state changes back.
    setConfirming(null);
    setListMessage(null);
    setBusyId(device.id);
    let changed = false;
    try {
      const res = await postAdminAction<{ ledgerSeq: string }>('/api/admin/devices', {
        action: 'set_state', deviceId: device.id, state,
      });
      await reload();
      setListMessage({
        kind: 'notice',
        text: `Gerät ${deviceName(device)} wurde ${state === 'active' ? 'freigegeben' : 'gesperrt'} (Protokoll-Eintrag #${res.ledgerSeq}).`,
      });
      changed = true;
    } catch (err) {
      setListMessage({ kind: 'error', text: err instanceof Error ? err.message : 'Statuswechsel fehlgeschlagen.' });
    } finally {
      setBusyId(null);
      // The row shows the other button after the change and the same one after a failure.
      focusStateButton(actionButtonId(device.id), changed ? state : device.state);
    }
  };

  // The inventory as a file: the same filter as the rows on screen (deviceList), and a ledger entry that names who
  // read it.
  const handleExport = async (format: 'csv' | 'json'): Promise<void> => {
    setListMessage(null);
    setExportMessage(null);
    setExporting(format);
    try {
      const seq = await exportDevices(format, { search, zone: zoneFilter, status: statusFilter });
      setExportMessage({
        kind: 'notice',
        text: `Gerätebestand als ${format.toUpperCase()}-Datei exportiert und als Eintrag #${seq} protokolliert.`,
      });
    } catch (err) {
      setExportMessage({ kind: 'error', text: err instanceof Error ? err.message : 'Export fehlgeschlagen.' });
    } finally {
      setExporting(null);
    }
  };

  // Without the remote control and without the right to change there is nothing a row could offer.
  const showActions = mayUseDesk || canManage;

  // The chosen devices of one zone, or the mixed hint. A tenant of the internal zone does not appear for
  // customer devices, and the other way round, as at every row.
  const chosenDevices = filteredDevices.filter((device) => batch.selected.has(device.id));
  const chosenZones = new Set(chosenDevices.map((device) => device.zone));
  const batchZone = chosenDevices.length === 0 ? null : chosenZones.size > 1 ? 'mixed' : [...chosenZones][0];
  const batchTenants =
    batchZone === null || batchZone === 'mixed'
      ? []
      : data.tenants.filter((t) => (t.kind === 'internal') === (batchZone === 'intern'));

  const pendingVisible = filteredDevices.filter((device) => device.state === 'pending');
  const allPendingChosen = batch.selected.size > 0 && pendingVisible.every((d) => batch.selected.has(d.id));
  const toggleAllPending = (): void =>
    batch.setSelected(allPendingChosen ? new Set() : new Set(pendingVisible.slice(0, BATCH_MAX).map((d) => d.id)));
  const atCap = batch.selected.size >= BATCH_MAX;

  return (
    <div className="devices-page">
      <DevicesHeader
        data={data}
        canManage={canManage}
        mayUseDesk={mayUseDesk}
        canExport={canExport}
        exporting={exporting}
        onExport={(format) => void handleExport(format)}
        onReload={() => void reload()}
        exportMessage={exportMessage}
      />

      {canManage && data.summary.pending > 0 ? (
        <DevicesBatchBar
          selectedCount={batch.selected.size}
          zoneState={batchZone === null ? null : batchZone === 'mixed' ? 'mixed' : 'single'}
          tenants={batchTenants}
          tenantId={batch.tenantId}
          onTenantChange={batch.setTenantId}
          busy={batch.busy}
          asking={batch.asking}
          onAsk={batch.ask}
          onConfirm={() => void batch.run()}
          onCancelAsk={batch.cancelAsk}
          onClearSelection={batch.clear}
          result={batch.result}
        />
      ) : null}

      <section className="panel devices-table" aria-label="Geräteliste und Filter">
        <div className="panel-header">
          <div>
            <h2>Gerätebestand ({filteredDevices.length} von {data.devices.length})</h2>
            <p className="panel-desc">Suche nach Hostname, RustDesk-ID, Betriebssystem, Benutzer oder Mandant.</p>
          </div>
        </div>

        <div className="filter-bar">
          <label>
            Suche
            <input
              type="search"
              placeholder="Hostname, RustDesk-ID, OS, Mandant…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </label>
          <label>
            Zone
            <select value={zoneFilter} onChange={(e) => setZoneFilter(e.target.value as DeviceZoneFilter)}>
              {ZONE_FILTERS.map((zone) => (
                <option key={zone.value} value={zone.value}>{zone.label}</option>
              ))}
            </select>
          </label>
          <label>
            Status
            <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as DeviceStatusFilter)}>
              {STATUS_FILTERS.map((status) => (
                <option key={status.value} value={status.value}>{status.label}</option>
              ))}
            </select>
          </label>
        </div>

        <ScrollingTable className="devices-rows">
          <table role="table">
            <thead>
              <tr>
                {canManage ? (
                  <th scope="col">
                    <input
                      type="checkbox"
                      aria-label="Alle sichtbaren wartenden Geräte für die Sammel-Freigabe wählen"
                      checked={allPendingChosen}
                      onChange={toggleAllPending}
                    />
                  </th>
                ) : null}
                <th scope="col">Status</th>
                <th scope="col">Gerät &amp; System</th>
                <th scope="col">RustDesk-ID &amp; Zone</th>
                <th scope="col">Mandant</th>
                <th scope="col">Letzter Heartbeat</th>
                {showActions ? <th scope="col">Aktionen</th> : null}
              </tr>
            </thead>
            <tbody role="rowgroup">
              {filteredDevices.length === 0 ? (
                <tr role="row">
                  <td role="cell" colSpan={showActions ? (canManage ? 7 : 6) : canManage ? 6 : 5} className="empty-state">
                    Keine Geräte für den gewählten Filter vorhanden.
                  </td>
                </tr>
              ) : (
                filteredDevices.map((device) => (
                  <DevicesRow
                    key={device.id}
                    device={device}
                    canManage={canManage}
                    mayUseDesk={mayUseDesk}
                    busy={busyId === device.id}
                    selected={batch.selected.has(device.id)}
                    onToggleSelect={batch.toggle}
                    confirming={confirming}
                    selectedTenant={tenantSelections[device.id] ?? device.tenantId ?? ''}
                    compatibleTenants={data.tenants.filter((t) => (t.kind === 'internal') === (device.zone === 'intern'))}
                    onTenantChange={(id, tenantId) => setTenantSelections((prev) => ({ ...prev, [id]: tenantId }))}
                    onAssign={(d) => void handleAssign(d)}
                    onAskToggle={(id) => setConfirming(id)}
                    onConfirmToggle={(d, state) => void handleStateToggle(d, state)}
                    onCancelToggle={(id, state) => {
                      setConfirming(null);
                      focusStateButton(actionButtonId(id), state);
                    }}
                  />
                ))
              )}
            </tbody>
          </table>
        </ScrollingTable>
        {atCap ? (
          <p className="hinweis">
            Höchstens 100 Geräte je Anmeldung. Die übrigen bitte in einem zweiten Durchgang wählen.
          </p>
        ) : null}
        {messageLine(listMessage)}
      </section>

      {canManage ? (
        <DevicesTenantForm onCreated={async () => { await reload(); }} />
      ) : null}
    </div>
  );
}
