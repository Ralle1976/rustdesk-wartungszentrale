'use client';
import { useMemo, useState } from 'react';
import { patchAdminAction, postAdminAction } from '../../features/admin/clientAction';
import type { AdminDeviceRow, DevicesDashboardData } from '../../features/admin/devices';
import { matchesDeviceFilter, type DeviceStatusFilter } from '../../features/devices/deviceList';
import { BATCH_MAX } from '../../features/devices/assignRule';
import { useFocusWhenReady } from '../../components/focus-when-ready';
import { messageLine, type Message } from '../../components/message-line';
import { ScrollingTable } from '../../components/scrolling-table';
import { exportDevices } from './devices-actions';
import { deviceName } from './devices-labels';
import { DevicesBatchBar } from './devices-batch-bar';
import { DevicesHeader } from './devices-header';
import { DevicesToolbar } from './devices-toolbar';
import { DevicesTenantForm } from './devices-tenant-form';
import { useBatchRun } from './use-batch-run';
import { useGroups, type DeviceGroup } from './use-groups';
import { useUnassignRun } from './use-unassign-run';
import { DevicesRowV2 } from './devices-row-v2';
import { FolderTreeItem, buildGroupTree, type GroupTreeItem } from './devices-folder-tree';
import { actionButtonId } from './devices-row';

type Props = {
  initialData: DevicesDashboardData;
  // The groups of the tree come with the page: the tree is never empty, even before the first read of the browser.
  initialGroups: DeviceGroup[];
  // The address of the page may name a tenant or a group (the breadcrumb of a device leads here).
  initialTenant: string;
  initialGroup: string;
  canManage: boolean;
  mayUseDesk: boolean;
  canExport: boolean;
  actorName: string;
};

export function DevicesPanel({ initialData, initialGroups, initialTenant, initialGroup, canManage, mayUseDesk, canExport, actorName }: Props) {
  const [data, setData] = useState<DevicesDashboardData>(initialData);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<DeviceStatusFilter>('all');
  const [selectedGroup, setSelectedGroup] = useState<string>(
    initialGroups.some((group) => group.id === initialGroup) ? initialGroup : '__all__',
  );
  const [tenantFilter, setTenantFilter] = useState<string>(
    initialData.tenants.some((tenant) => tenant.id === initialTenant) ? initialTenant : '',
  );
  const [busyId, setBusyId] = useState<string | null>(null);
  const [listMessage, setListMessage] = useState<Message | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [exporting, setExporting] = useState<'csv' | 'json' | null>(null);
  const [exportMessage, setExportMessage] = useState<Message | null>(null);
  const { groups, reloadGroups } = useGroups(initialGroups);

  const reload = async (): Promise<DevicesDashboardData | null> => {
    const res = await fetch('/api/admin/devices', { cache: 'no-store' });
    if (!res.ok) return null;
    const fresh = (await res.json()) as DevicesDashboardData;
    setData(fresh);
    return fresh;
  };

  const batch = useBatchRun({ actorName, reload, readDevices: () => data.devices, setListMessage });
  const unassign = useUnassignRun({ reload, setListMessage });

  const filteredDevices = useMemo(() => {
    const current: { search: string; zone: 'all' | 'kunden' | 'intern'; status: DeviceStatusFilter } = {
      search,
      zone: 'all',
      status: statusFilter,
    };
    let list = data.devices.filter((device) => matchesDeviceFilter(device, current));
    if (tenantFilter) list = list.filter((d) => d.tenantId === tenantFilter);
    if (selectedGroup === '__internal__') {
      list = list.filter((d) => d.tenantKind === 'internal' && !d.groupId);
    } else if (selectedGroup === '__all__') {
      // alles anzeigen
    } else {
      list = list.filter((d) => d.groupId === selectedGroup);
    }
    return list;
  }, [data.devices, search, statusFilter, tenantFilter, selectedGroup]);

  const focusStateButton = useFocusWhenReady();

  const handleStateToggle = async (device: AdminDeviceRow, state: 'active' | 'disabled'): Promise<void> => {
    setConfirming(null);
    setListMessage(null);
    setExportMessage(null);
    setBusyId(device.id);
    try {
      const res = await postAdminAction<{ ledgerSeq: string }>('/api/admin/devices', {
        action: 'set_state', deviceId: device.id, state,
      });
      await reload();
      await reloadGroups();
      setListMessage({
        kind: 'notice',
        text: `Gerät ${deviceName(device)} wurde ${state === 'active' ? 'freigegeben' : 'gesperrt'} (Protokoll-Eintrag #${res.ledgerSeq}).`,
      });
    } catch (err) {
      setListMessage({ kind: 'error', text: err instanceof Error ? err.message : 'Statuswechsel fehlgeschlagen.' });
    } finally {
      setBusyId(null);
      focusStateButton(actionButtonId(device.id), state);
    }
  };

  const handleAssign = async (deviceId: string, tenantId: string): Promise<void> => {
    setListMessage(null);
    setExportMessage(null);
    setBusyId(deviceId);
    try {
      const device = data.devices.find((d) => d.id === deviceId);
      const res = await postAdminAction<{ ledgerSeq: string }>('/api/admin/devices', {
        action: 'assign', deviceId, tenantId,
      });
      await reload();
      await reloadGroups();
      setListMessage({
        kind: 'notice',
        text: `Gerät ${device ? deviceName(device) : deviceId} wurde zugeordnet und freigegeben (Protokoll-Eintrag #${res.ledgerSeq}).`,
      });
    } catch (err) {
      setListMessage({ kind: 'error', text: err instanceof Error ? err.message : 'Zuordnung fehlgeschlagen.' });
    } finally {
      setBusyId(null);
    }
  };

  const handleMetaUpdate = async (device: AdminDeviceRow, field: 'alias' | 'notes' | 'group', value: string): Promise<void> => {
    setListMessage(null);
    setExportMessage(null);
    setBusyId(device.id);
    try {
      const body: Record<string, unknown> = { action: 'meta', deviceId: device.id };
      if (field === 'alias') body.alias = value;
      if (field === 'notes') body.notes = value;
      if (field === 'group') body.groupId = value || null;
      // The step-up of the Passkey belongs to this call too: after five minutes without a confirmation the server
      // asks for it, and the reader has to confirm rather than read a refusal.
      await patchAdminAction('/api/admin/devices', body);
      await reload();
      await reloadGroups();
      setListMessage({ kind: 'notice', text: `Gerät ${deviceName(device)} wurde aktualisiert.` });
    } catch (err) {
      setListMessage({ kind: 'error', text: err instanceof Error ? err.message : 'Aktualisierung fehlgeschlagen.' });
    } finally {
      setBusyId(null);
    }
  };

  const handleExport = async (format: 'csv' | 'json'): Promise<void> => {
    setListMessage(null);
    setExportMessage(null);
    setExporting(format);
    try {
      const seq = await exportDevices(format, { search, zone: 'all', status: statusFilter });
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

  const showActions = mayUseDesk || canManage;

  const chosenDevices = filteredDevices.filter((device) => batch.selected.has(device.id));
  const chosenZones = new Set(chosenDevices.map((device) => device.zone));
  const batchZone = chosenDevices.length === 0 ? null : chosenZones.size > 1 ? 'mixed' : [...chosenZones][0];
  const batchTenants =
    batchZone === null || batchZone === 'mixed'
      ? []
      : data.tenants.filter((t) => (t.kind === 'internal') === (batchZone === 'intern'));

  const pendingCount = data.devices.filter((d) => d.state === 'pending').length;
  const pendingVisible = filteredDevices.filter((device) => device.state === 'pending');
  const allPendingChosen = batch.selected.size > 0 && pendingVisible.every((d) => batch.selected.has(d.id));
  const toggleAllPending = (): void =>
    batch.setSelected(allPendingChosen ? new Set() : new Set(pendingVisible.slice(0, BATCH_MAX).map((d) => d.id)));
  const atCap = batch.selected.size >= BATCH_MAX;

  const tree: GroupTreeItem[] = buildGroupTree(
    groups.map((g) => ({ ...g, deviceCount: data.devices.filter((d) => d.groupId === g.id).length, tenantKind: data.tenants.find((t) => t.id === g.tenantId)?.kind ?? null })),
    data.tenants,
  );

  return (
    <div className="devices-page">
      <DevicesHeader
        data={data}
        canManage={canManage}
        mayUseDesk={mayUseDesk}
        canExport={canExport}
        exporting={exporting}
        onExport={(format) => void handleExport(format)}
        onReload={() => {
          void reload();
          void reloadGroups();
        }}
        exportMessage={exportMessage}
      />

      {canManage && data.summary.pending > 0 ? (
        <p className="hinweis banner-pending">
          {pendingCount} neue Gerät{pendingCount === 1 ? '' : 'e'} warten auf Zuordnung. In der Liste links oder in der
          Sammel-Freigabe unten einem Mandanten zuordnen und freigeben.
        </p>
      ) : null}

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
            <p className="panel-desc">Suche nach Hostname, RustDesk-ID, Alias, Benutzer oder Mandant.</p>
          </div>
        </div>

        <DevicesToolbar
          search={search}
          onSearchChange={setSearch}
          tenantFilter={tenantFilter}
          onTenantChange={setTenantFilter}
          tenants={data.tenants}
          statusFilter={statusFilter}
          onStatusChange={setStatusFilter}
        />

        <aside className="device-folder-tree" aria-label="Firmen und Gruppen">
          <h3>Firmen &amp; Gruppen</h3>
          <ul className="folder-tree">
            {tree.map((node) => (
              <FolderTreeItem
                key={node.id}
                node={node}
                selectedId={selectedGroup}
                onSelect={(id) => setSelectedGroup(id)}
              />
            ))}
          </ul>
        </aside>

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
                <th scope="col">Gerät &amp; Alias</th>
                <th scope="col">RustDesk-ID &amp; Zone</th>
                <th scope="col">Firma / Gruppe</th>
                <th scope="col">OS &amp; Version</th>
                <th scope="col">Angemeldeter User</th>
                <th scope="col">Letzter Heartbeat</th>
                {showActions ? <th scope="col">Verbinden</th> : null}
                {showActions ? <th scope="col">Aktionen</th> : null}
              </tr>
            </thead>
            <tbody role="rowgroup">
              {filteredDevices.length === 0 ? (
                <tr role="row">
                  <td role="cell" colSpan={showActions ? (canManage ? 10 : 9) : canManage ? 8 : 7} className="empty-state">
                    Keine Geräte für den gewählten Filter vorhanden.
                  </td>
                </tr>
              ) : (
                filteredDevices.map((device) => (
                  <DevicesRowV2
                    key={device.id}
                    device={device}
                    canManage={canManage}
                    mayUseDesk={mayUseDesk}
                    busy={busyId === device.id || unassign.busyId === device.id}
                    selected={batch.selected.has(device.id)}
                    onToggleSelect={batch.toggle}
                    confirming={confirming}
                    compatibleTenants={data.tenants.filter((t) => (t.kind === 'internal') === (device.zone === 'intern'))}
                    onAskToggle={(id) => setConfirming(id)}
                    onConfirmToggle={(d, state) => void handleStateToggle(d, state)}
                    onCancelToggle={(id, state) => {
                      setConfirming(null);
                      focusStateButton(actionButtonId(id), state);
                    }}
                    onMetaUpdate={handleMetaUpdate}
                    unassignAsking={unassign.askingId === device.id}
                    onAskUnassign={unassign.ask}
                    onConfirmUnassign={(d) => void unassign.run(d)}
                    onCancelUnassign={unassign.cancel}
                    // Only the groups of the tenant of the device: a group of another tenant is refused by the server.
                    groups={groups.filter((group) => group.tenantId === device.tenantId)}
                    onGroupChange={(groupId) => setSelectedGroup(groupId || '__all__')}
                    onAssign={(deviceId, tenantId) => void handleAssign(deviceId, tenantId)}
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
        <DevicesTenantForm onCreated={async () => { await reload(); await reloadGroups(); }} />
      ) : null}
    </div>
  );
}
