'use client';
import Link from 'next/link';
import { useMemo, useState } from 'react';
import { postAdminAction } from '../../features/admin/clientAction';
import type { AdminDeviceRow, DevicesDashboardData } from '../../features/admin/devices';
import { useFocusWhenReady } from '../../components/focus-when-ready';
import { Icon } from '../../components/icons';
import { RowConfirm } from '../../components/row-confirm';
import { ScrollingTable } from '../../components/scrolling-table';
import { formatMinute } from '../../lib/pageTime';
import {
  STATUS_FILTERS,
  ZONE_FILTERS,
  deviceName,
  matchesStatus,
  nextStep,
  statusBadge,
  zoneLabel,
  type StatusFilter,
  type ZoneFilter,
} from './devices-labels';

type Props = {
  initialData: DevicesDashboardData;
  canManage: boolean;
  // Decided on the server: read-only roles do not reach the remote control (docs/SSO_AND_ENTERPRISE_ADMIN.md).
  mayUseDesk: boolean;
};

// The result of the last action, shown by the list or by the form that caused it.
type Message = { kind: 'error' | 'notice'; text: string };

function messageLine(message: Message | null) {
  if (!message) return null;
  return message.kind === 'error' ? (
    <p className="fehler" role="alert">
      {message.text}
    </p>
  ) : (
    <p className="erfolg" role="status">
      {message.text}
    </p>
  );
}

// One row has one button for its state, called "Sperren" or "Freigeben": the focus finds it again by this id.
const actionButtonId = (deviceId: string): string => `geraete-aktion-${deviceId}`;

export function DevicesPanel({ initialData, canManage, mayUseDesk }: Props) {
  const [data, setData] = useState<DevicesDashboardData>(initialData);
  const [search, setSearch] = useState('');
  const [zoneFilter, setZoneFilter] = useState<ZoneFilter>('all');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [tenantSelections, setTenantSelections] = useState<Record<string, string>>({});
  const [newTenantName, setNewTenantName] = useState('');
  // As with the invitation: the hint is for a field that was written in and emptied again.
  const [tenantNameTouched, setTenantNameTouched] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [listMessage, setListMessage] = useState<Message | null>(null);
  // The device whose lock is asked about; null while no question is open.
  const [confirming, setConfirming] = useState<string | null>(null);
  const [formMessage, setFormMessage] = useState<Message | null>(null);

  const reload = async (): Promise<void> => {
    const res = await fetch('/api/admin/devices', { cache: 'no-store' });
    if (res.ok) {
      setData((await res.json()) as DevicesDashboardData);
    }
  };

  const filteredDevices = useMemo(() => {
    const q = search.trim().toLowerCase();
    return data.devices.filter((d) => {
      if (zoneFilter !== 'all' && d.zone !== zoneFilter) return false;
      if (!matchesStatus(d, statusFilter)) return false;
      if (q !== '') {
        const hay = [d.hostname, d.rustdeskId, d.tenantName, d.os, d.username, d.zone, d.deviceUuid]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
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

  const handleCreateTenant = async (event: React.FormEvent): Promise<void> => {
    event.preventDefault();
    if (!newTenantName.trim()) return;
    setFormMessage(null);
    setBusyId('new-tenant');
    try {
      const res = await postAdminAction<{ ledgerSeq: string; tenant: { name: string } }>('/api/admin/devices', {
        action: 'create_tenant',
        name: newTenantName.trim(),
        contractStatus: 'active',
      });
      setNewTenantName('');
      setTenantNameTouched(false);
      await reload();
      setFormMessage({ kind: 'notice', text: `Mandant „${res.tenant.name}“ wurde angelegt (Protokoll-Eintrag #${res.ledgerSeq}).` });
    } catch (err) {
      setFormMessage({ kind: 'error', text: err instanceof Error ? err.message : 'Mandant konnte nicht erstellt werden.' });
    } finally {
      setBusyId(null);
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
          {mayUseDesk ? (
            <>
              {' '}
              Das <span className="devices-nowrap">VR-Steuerpult</span> ist die Fernwartung mit Tastatur, Tastfeld und
              Monitorwahl: Eingaben gehen an die verbundene Sitzung.
            </>
          ) : null}
        </p>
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
            <select value={zoneFilter} onChange={(e) => setZoneFilter(e.target.value as ZoneFilter)}>
              {ZONE_FILTERS.map((zone) => (
                <option key={zone.value} value={zone.value}>
                  {zone.label}
                </option>
              ))}
            </select>
          </label>
          <label>
            Status
            <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as StatusFilter)}>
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

      {canManage ? (
        <section className="panel" aria-label="Mandant anlegen">
          <div className="panel-header">
            <div>
              <h2>Mandant anlegen</h2>
              <p className="panel-desc">
                Neuer Mandant für Geräte aus der Kunden-Zone. Wartende Geräte lassen sich ihm danach direkt zuordnen.
              </p>
            </div>
          </div>
          <form className="inline-form" onSubmit={(e) => void handleCreateTenant(e)}>
            <label htmlFor="tenant-name">
              Name des Mandanten
              <input
                id="tenant-name"
                type="text"
                maxLength={200}
                placeholder="z. B. Musterbau GmbH"
                value={newTenantName}
                onChange={(e) => {
                  setNewTenantName(e.target.value);
                  setTenantNameTouched(true);
                }}
              />
            </label>
            <button type="submit" className="btn-primary" disabled={busyId === 'new-tenant' || newTenantName.trim() === ''}>
              + Mandant anlegen
            </button>
          </form>
          {tenantNameTouched && newTenantName.trim() === '' ? (
            <p className="cell-sub">Noch kein Name eingegeben.</p>
          ) : null}
          {messageLine(formMessage)}
        </section>
      ) : null}
    </div>
  );
}
