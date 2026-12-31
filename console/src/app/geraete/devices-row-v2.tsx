'use client';
import { useState } from 'react';
import Link from 'next/link';
import { Icon } from '../../components/icons';
import type { AdminDeviceRow } from '../../features/admin/devices';
import { lockVerdict } from '../../features/devices/lockRule';
import { unassignVerdict } from '../../features/devices/unassignRule';
import { RowConfirm } from '../../components/row-confirm';
import { formatPageTime } from '../../lib/pageTime';
import { deviceName, statusBadge, unassignQuestion } from './devices-labels';
import { actionButtonId, unassignButtonId } from './devices-row';

interface DevicesRowV2Props {
  device: AdminDeviceRow;
  canManage: boolean;
  mayUseDesk: boolean;
  busy: boolean;
  selected: boolean;
  onToggleSelect: (deviceId: string) => void;
  confirming: string | null;
  compatibleTenants: Array<{ id: string; kind: string; name: string; deviceCount: number }>;
  // Ein wartendes Gerät direkt diesem Mandanten zuordnen und freigeben (Einzelgeräte-Zuweisung pro Zeile).
  onAssign?: (deviceId: string, tenantId: string) => void;
  onAskToggle: (deviceId: string) => void;
  onConfirmToggle: (device: AdminDeviceRow, state: 'active' | 'disabled') => void;
  onCancelToggle: (deviceId: string, state: string) => void;
  onMetaUpdate: (device: AdminDeviceRow, field: 'alias' | 'notes' | 'group', value: string) => void;
  unassignAsking: boolean;
  onAskUnassign: (deviceId: string) => void;
  onConfirmUnassign: (device: AdminDeviceRow) => void;
  onCancelUnassign: (deviceId: string) => void;
  groups: Array<{ id: string; name: string }>;
  onGroupChange?: (groupId: string | null) => void;
}

export function DevicesRowV2({
  device,
  canManage,
  mayUseDesk,
  busy,
  selected,
  onToggleSelect,
  confirming,
  compatibleTenants,
  onAssign,
  onAskToggle,
  onConfirmToggle,
  onCancelToggle,
  onMetaUpdate,
  unassignAsking,
  onAskUnassign,
  onConfirmUnassign,
  onCancelUnassign,
  groups,
  onGroupChange,
}: DevicesRowV2Props) {
  const badge = statusBadge(device);
  const isBusy = busy;
  const isConfirming = confirming === device.id;
  const [alias, setAlias] = useState(device.alias ?? '');
  const [notes, setNotes] = useState(device.notes ?? '');
  const [rowTenantId, setRowTenantId] = useState<string>('');
  const showActions = mayUseDesk || canManage;
  // The sessions of this device, named with the whole identity triple: the ID alone would list every device that
  // carries the ID.
  const sessionsHref = `/sitzungen?${new URLSearchParams({
    device: device.rustdeskId,
    uuid: device.deviceUuid,
    zone: device.zone,
  })}`;

  const copyId = (): void => {
    navigator.clipboard.writeText(device.rustdeskId).catch(() => undefined);
  };

  return (
    <tr role="row">
      {canManage ? (
        <td role="cell">
          {device.state === 'pending' ? (
            <input
              type="checkbox"
              aria-label={`Gerät ${device.rustdeskId} für die Sammel-Freigabe wählen`}
              checked={selected}
              onChange={() => onToggleSelect(device.id)}
            />
          ) : null}
        </td>
      ) : null}
      <td role="cell">
        <span className={badge.className}>{badge.label}</span>
        {device.addressChanged ? <span className="pill pill-danger">⚠ Adresse geändert</span> : null}
      </td>
      <td role="cell">
        <div className="device-main">
          <div className="device-hostname">
            <Link href={`/geraete/${device.id}`} title="Dieses Gerät ansehen">
              {device.hostname || 'Unbenanntes System'}
            </Link>
          </div>
          {device.alias ? <div className="device-alias">Alias: {device.alias}</div> : null}
          <div className="device-facts">
            <span className="device-os-version">
              {device.os ? <span>{device.os}</span> : null}
              {device.clientVersion ? <span className="device-nowrap">RustDesk {device.clientVersion}</span> : null}
            </span>
            {device.username ? <div className="device-nowrap">Angemeldet: {device.username}</div> : null}
          </div>
          {canManage ? (
            <div className="device-edit">
              <label>
                Alias
                <input
                  type="text"
                  value={alias}
                  onChange={(e) => setAlias(e.target.value)}
                  onBlur={() => void onMetaUpdate(device, 'alias', alias)}
                  maxLength={120}
                />
              </label>
              <label>
                Notiz
                <input
                  type="text"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  onBlur={() => void onMetaUpdate(device, 'notes', notes)}
                />
              </label>
              <label>
                Gruppe
                <select
                  value={device.groupId ?? ''}
                  onChange={(e) => {
                    void onMetaUpdate(device, 'group', e.target.value);
                    if (onGroupChange) onGroupChange(e.target.value || null);
                  }}
                >
                  <option value="">Keine Gruppe</option>
                  {groups.map((g) => (
                    <option key={g.id} value={g.id}>{g.name}</option>
                  ))}
                </select>
              </label>
            </div>
          ) : null}
        </div>
      </td>
      <td role="cell" data-label="RustDesk-ID">
        <div className="device-id">
          <Link href={sessionsHref} className="device-id-value" title="Die Sitzungen dieses Geräts">
            {device.rustdeskId}
          </Link>
          <button
            type="button"
            className="btn-copy"
            title="RustDesk-ID in die Zwischenablage kopieren"
            onClick={copyId}
            aria-label={`ID ${device.rustdeskId} kopieren`}
          >
            <Icon name="download" size={12} />
          </button>
        </div>
        <div className="device-nowrap">{device.zone === 'intern' ? 'Interne Zone' : 'Kunden-Zone'}</div>
      </td>
      <td role="cell" data-label="Firma / Gruppe">
        {canManage && device.state === 'pending' ? (
          <div className="device-tenant">
            <select
              aria-label={`Mandant für ${device.rustdeskId}`}
              value={rowTenantId}
              onChange={(e) => setRowTenantId(e.target.value)}
            >
              <option value="">Mandant wählen …</option>
              {compatibleTenants.map((tenant) => (
                <option key={tenant.id} value={tenant.id}>{tenant.name}</option>
              ))}
            </select>
            <button
              type="button"
              className="btn-success btn-sm"
              disabled={busy || !rowTenantId}
              onClick={() => void onAssign?.(device.id, rowTenantId)}
            >
              Freigeben
            </button>
            {compatibleTenants.length === 0 ? (
              <div className="cell-sub">Noch kein Mandant für diese Zone. Legen Sie unten einen an.</div>
            ) : null}
          </div>
        ) : (
          <div className="device-tenant">
            {device.tenantName ? <span>{device.tenantName}</span> : <span className="device-muted">Kein Mandant</span>}
            {device.groupName ? <span className="device-group">· {device.groupName}</span> : null}
          </div>
        )}
      </td>
      <td role="cell" data-label="OS &amp; Version">
        <div className="device-nowrap">
          {device.os || device.clientVersion ? (
            <span className="device-os-version">
              {device.os ? <span>{device.os}</span> : null}
              {device.clientVersion ? <span className="device-nowrap">RustDesk {device.clientVersion}</span> : null}
            </span>
          ) : (
            <span className="device-muted">—</span>
          )}
        </div>
      </td>
      <td role="cell" data-label="User">
        <span className="device-nowrap">{device.username || '—'}</span>
      </td>
      <td role="cell" data-label="Heartbeat">
        <div className={device.lastSeenAt ? 'device-primary' : 'device-muted'}>
          {device.lastSeenAt ? formatPageTime(device.lastSeenAt) : 'Noch keine Meldung'}
        </div>
      </td>
      {showActions ? (
        <td role="cell" data-label="Verbinden">
          {device.state === 'active' && device.onlineStatus === 'online' ? (
            <a
              href={`rustdesk://${device.rustdeskId}`}
              className="btn btn-primary btn-sm"
              title={`Mit ${device.hostname || device.rustdeskId} verbinden`}
            >
              <Icon name="headset" size={12} /> Verbinden
            </a>
          ) : (
            <span className="device-muted">—</span>
          )}
        </td>
      ) : null}
      {showActions ? (
        <td role="cell" data-label="Aktionen">
          <div className="inline-actions">
            {mayUseDesk ? (
              <Link href="/steuerpult" className="btn btn-sm">
                <Icon name="headset" /> Steuerpult
              </Link>
            ) : null}
            {canManage && device.state === 'active' && lockVerdict({ state: device.state, tenant_id: device.tenantId }).ok
              ? isConfirming
                ? (
                    <RowConfirm
                      label="Sperren"
                      question={`Gerät ${deviceName(device)} sperren? Meldungen dieses Geräts kommen dann nicht mehr ins Protokoll.`}
                      busy={isBusy}
                      onConfirm={() => onConfirmToggle(device, 'disabled')}
                      onCancel={() => onCancelToggle(device.id, device.state)}
                    />
                  )
                : (
                    <button
                      id={actionButtonId(device.id)}
                      data-state={device.state}
                      type="button"
                      className="btn-sm"
                      disabled={isBusy}
                      onClick={() => onAskToggle(device.id)}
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
                onClick={() => onConfirmToggle(device, 'active')}
              >
                Freigeben
              </button>
            ) : null}
            {canManage && unassignVerdict({ state: device.state, tenant_id: device.tenantId }).ok ? (
              unassignAsking ? (
                <RowConfirm
                  label="Zurücknehmen"
                  question={unassignQuestion(device, compatibleTenants)}
                  busy={isBusy}
                  onConfirm={() => onConfirmUnassign(device)}
                  onCancel={() => onCancelUnassign(device.id)}
                />
              ) : (
                <button
                  id={unassignButtonId(device.id)}
                  type="button" className="btn-sm"
                  disabled={isBusy} onClick={() => onAskUnassign(device.id)}
                >
                  Zurücknehmen
                </button>
              )
            ) : null}
          </div>
        </td>
      ) : null}
    </tr>
  );
}
