'use client';
import Link from 'next/link';
import { useMemo, useState } from 'react';
import { postAdminAction } from '../../features/admin/clientAction';
import type { AdminDeviceRow, DevicesDashboardData } from '../../features/admin/devices';
import {
  matchesDeviceFilter,
  type DeviceStatusFilter,
  type DeviceZoneFilter,
} from '../../features/devices/deviceList';
import { useFocusWhenReady } from '../../components/focus-when-ready';
import { Icon } from '../../components/icons';
import { messageLine, type Message } from '../../components/message-line';
import { RowConfirm } from '../../components/row-confirm';
import { ScrollingTable } from '../../components/scrolling-table';
import { formatMinute } from '../../lib/pageTime';
import { exportDevices } from './devices-actions';
import {
  STATUS_FILTERS,
  ZONE_FILTERS,
  deviceName,
  nextStep,
  statusBadge,
  zoneLabel,
} from './devices-labels';
import { DevicesTenantForm } from './devices-tenant-form';

type Props = {
  initialData: DevicesDashboardData;
  canManage: boolean;
  // Decided on the server: read-only roles do not reach the remote control (docs/SSO_AND_ENTERPRISE_ADMIN.md).
  mayUseDesk: boolean;
  // Decided on the server as well: the inventory as a file is for the roles that may export (keyrule, mayExportAudit).
  canExport: boolean;
};

// One row has one button for its state, called "Sperren" or "Freigeben": the focus finds it again by this id.
const actionButtonId = (deviceId: string): string => `geraete-aktion-${deviceId}`;

export function DevicesPanel({ initialData, canManage, mayUseDesk, canExport }: Props) {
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

  const reload = async (): Promise<void> => {
    const res = await fetch('/api/admin/devices', { cache: 'no-store' });
    if (res.ok) {
      setData((await res.json()) as DevicesDashboardData);
    }
  };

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
        action: 'assign',
        deviceId: device.id,
        tenantId,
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
        action: 'set_state',
        deviceId: device.id,
        state,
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

  return (
    <div className="devices-page">
      <div className="page-header" id="uebersicht">
        <h1>Geräte</h1>
        <div className="page-actions">
          <button type="button" onClick={() => void reload()}>
            <Icon name="refresh" /> Aktualisieren
          </button>
          {canExport ? (
            <>
              <button type="button" onClick={() => void handleExport('csv')} disabled={exporting !== null}>
                <Icon name="download" /> {exporting === 'csv' ? 'Exportiere CSV…' : 'CSV exportieren'}
              </button>
              <button type="button" onClick={() => void handleExport('json')} disabled={exporting !== null}>
                <Icon name="download" /> {exporting === 'json' ? 'Exportiere JSON…' : 'JSON exportieren'}
              </button>
            </>
          ) : null}
          {mayUseDesk ? (
            <Link href="/steuerpult" className="btn btn-primary">
              <Icon name="headset" /> VR-Steuerpult öffnen
            </Link>
          ) : null}
        </div>
        <p className="page-subtitle">
          Die Geräte aller RustDesk-Zonen mit dem Stand ihrer letzten Meldung; „Aktualisieren“ liest den Stand neu
          ein.
          {canManage ? ' In jedem Eintrag ordnen Sie ein Gerät einem Mandanten zu, geben es frei oder sperren es.' : ''}
          {canExport
            ? ' Der gefilterte Bestand lässt sich als CSV- oder JSON-Datei exportieren; jeder Export steht in der Kette.'
            : ''}
          {mayUseDesk ? (
            <>
              {' '}
              Das <span className="devices-nowrap">VR-Steuerpult</span> ist die Fernwartung mit Tastatur, Tastfeld und
              Monitorwahl: Eingaben gehen an die verbundene Sitzung.
            </>
          ) : null}
        </p>
        {messageLine(exportMessage)}
      </div>

      <section className="kpi-grid" aria-label="Geräte-Kennzahlen">
        <div className="kpi-card" data-tone="accent">
          <span className="kpi-label">Geräte gesamt</span>
          <span className="kpi-value">{data.summary.total}</span>
        </div>
        <div className="kpi-card" data-tone={data.summary.online > 0 ? 'ok' : undefined}>
          <span className="kpi-label">Online</span>
          <span className="kpi-value">{data.summary.online}</span>
        </div>
        <div className="kpi-card" data-tone={data.summary.pending > 0 ? 'warn' : undefined}>
          <span className="kpi-label">Wartend auf Freigabe</span>
          <span className="kpi-value">{data.summary.pending}</span>
        </div>
        <div className="kpi-card">
          <span className="kpi-label">Offline / Inaktiv</span>
          <span className="kpi-value">{data.summary.offline}</span>
        </div>
        <div className="kpi-card" data-tone={data.summary.disabled > 0 ? 'danger' : undefined}>
          <span className="kpi-label">Gesperrt</span>
          <span className="kpi-value">{data.summary.disabled}</span>
        </div>
        <div className="kpi-card" data-tone={data.summary.addressAlarms > 0 ? 'danger' : undefined}>
          <span className="kpi-label">Adresse geändert</span>
          <span className="kpi-value">{data.summary.addressAlarms}</span>
        </div>
      </section>

      {!canManage ? (
        <p className="hinweis">
          Schreibgeschützte Ansicht: Zuordnung, Freigabe und Sperre von Geräten sind Eigentümern und Admins vorbehalten.
        </p>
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
                <option key={zone.value} value={zone.value}>
                  {zone.label}
                </option>
              ))}
            </select>
          </label>
          <label>
            Status
            <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as DeviceStatusFilter)}>
              {STATUS_FILTERS.map((status) => (
                <option key={status.value} value={status.value}>
                  {status.label}
                </option>
              ))}
            </select>
          </label>
        </div>

        <ScrollingTable className="devices-rows">
          <table role="table">
            <thead>
              <tr>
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
                  <td role="cell" colSpan={showActions ? 6 : 5} className="empty-state">
                    Keine Geräte für den gewählten Filter vorhanden.
                  </td>
                </tr>
              ) : (
                filteredDevices.map((device) => {
                  const badge = statusBadge(device);
                  const step = nextStep(device, canManage);
                  const compatibleTenants = data.tenants.filter(
                    (t) => (t.kind === 'internal') === (device.zone === 'intern'),
                  );
                  const selectedTenant = tenantSelections[device.id] ?? device.tenantId ?? '';
                  const isBusy = busyId === device.id;

                  return (
                    <tr key={device.id} role="row">
                      <td role="cell">
                        <div className="inline-actions">
                          <span className={badge.className}>{badge.label}</span>
                          {device.addressChanged ? (
                            <span className="pill pill-danger">⚠ Adresse geändert</span>
                          ) : null}
                        </div>
                        {step ? (
                          <div className="cell-sub">
                            {step.lead} <span className="cell-step">{step.todo}</span>
                          </div>
                        ) : null}
                      </td>
                      <td role="cell">
                        <div className="cell-primary">{device.hostname || 'Unbenanntes System'}</div>
                        {device.os || device.clientVersion ? (
                          <div className="cell-sub devices-facts">
                            {device.os ? <span>{device.os}</span> : null}
                            {device.clientVersion ? (
                              <span className="devices-nowrap">RustDesk {device.clientVersion}</span>
                            ) : null}
                          </div>
                        ) : (
                          <div className="cell-sub">Noch kein Systeminventar</div>
                        )}
                        {device.username ? <div className="cell-sub devices-nowrap">Angemeldet: {device.username}</div> : null}
                      </td>
                      <td role="cell" data-label="RustDesk-ID">
                        <div className="cell-primary devices-num">
                          {/* The ID leads to the sessions of the device: the place where the remote support is read. */}
                          <Link
                            href={`/sitzungen?device=${encodeURIComponent(device.rustdeskId)}`}
                            title="Sitzungen dieses Geräts ansehen"
                          >
                            {device.rustdeskId}
                          </Link>
                        </div>
                        <div className="cell-sub devices-nowrap">{zoneLabel(device.zone)}</div>
                      </td>
                      <td role="cell" data-label="Mandant">
                        {canManage && device.state === 'pending' ? (
                          <div className="inline-actions">
                            <select
                              aria-label={`Mandant für ${device.rustdeskId}`}
                              value={selectedTenant}
                              onChange={(e) =>
                                setTenantSelections((prev) => ({ ...prev, [device.id]: e.target.value }))
                              }
                            >
                              {compatibleTenants.length === 0 ? (
                                <option value="">Kein passender Mandant</option>
                              ) : (
                                <>
                                  <option value="">Mandant wählen …</option>
                                  {compatibleTenants.map((tenant) => (
                                    <option key={tenant.id} value={tenant.id}>
                                      {tenant.name}
                                    </option>
                                  ))}
                                </>
                              )}
                            </select>
                            <button
                              type="button"
                              className="btn-success btn-sm"
                              disabled={isBusy || !selectedTenant}
                              onClick={() => void handleAssign(device)}
                            >
                              Freigeben
                            </button>
                            {compatibleTenants.length === 0 ? (
                              <div className="cell-sub">Noch kein Mandant für diese Zone. Legen Sie unten einen an.</div>
                            ) : null}
                          </div>
                        ) : (
                          <div className={device.tenantName ? 'cell-primary' : 'cell-sub'}>
                            {device.tenantName || 'Kein Mandant'}
                          </div>
                        )}
                      </td>
                      <td role="cell" data-label="Gemeldet">
                        <div className={device.lastSeenAt ? 'cell-primary devices-num' : 'cell-sub'}>
                          {device.lastSeenAt ? formatMinute(device.lastSeenAt) : 'Noch keine Meldung'}
                        </div>
                        <div className="cell-sub">
                          Erstkontakt <span className="devices-num">{formatMinute(device.firstSeenAt)}</span>
                        </div>
                      </td>
                      {showActions ? (
                        <td role="cell" data-label="Aktionen">
                          <div className="inline-actions">
                            {mayUseDesk ? (
                              <Link
                                href="/steuerpult"
                                className="btn btn-sm"
                              >
                                <Icon name="headset" /> Steuerpult
                              </Link>
                            ) : null}
                            {canManage && device.state === 'active'
                              ? confirming === device.id
                                ? (
                                    <RowConfirm
                                      label="Sperren"
                                      question={`Gerät ${deviceName(device)} sperren? Meldungen dieses Geräts kommen dann nicht mehr ins Protokoll.`}
                                      busy={isBusy}
                                      onConfirm={() => void handleStateToggle(device, 'disabled')}
                                      onCancel={() => {
                                        setConfirming(null);
                                        focusStateButton(actionButtonId(device.id), device.state);
                                      }}
                                    />
                                  )
                                : (
                                    <button
                                      id={actionButtonId(device.id)}
                                      data-state={device.state}
                                      type="button"
                                      className="btn-sm"
                                      disabled={isBusy}
                                      onClick={() => setConfirming(device.id)}
                                    >
                                      Sperren
                                    </button>
                                  )
                              : null}
                            {canManage && device.state === 'disabled' ? (
                              <button
                                id={actionButtonId(device.id)}
                                data-state={device.state}
                                type="button"
                                className="btn-success btn-sm"
                                disabled={isBusy}
                                onClick={() => void handleStateToggle(device, 'active')}
                              >
                                Freigeben
                              </button>
                            ) : null}
                          </div>
                        </td>
                      ) : null}
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </ScrollingTable>
        {messageLine(listMessage)}
      </section>

      {canManage ? <DevicesTenantForm onCreated={reload} /> : null}
    </div>
  );
}
