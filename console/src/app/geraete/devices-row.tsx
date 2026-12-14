'use client';
import Link from 'next/link';
import type { AdminDeviceRow, AdminTenantRow } from '../../features/admin/devices';
import { lockVerdict } from '../../features/devices/lockRule';
import { unassignVerdict } from '../../features/devices/unassignRule';
import { Icon } from '../../components/icons';
import { RowConfirm } from '../../components/row-confirm';
import { formatMinute } from '../../lib/pageTime';
import { deviceName, nextStep, statusBadge, unassignQuestion, zoneLabel } from './devices-labels';

type Props = {
  device: AdminDeviceRow;
  // The tenants of the device's zone; the row offers them for the single assignment.
  compatibleTenants: AdminTenantRow[];
  selectedTenant: string;
  onTenantChange: (deviceId: string, tenantId: string) => void;
  onAssign: (device: AdminDeviceRow) => void;
  busy: boolean;
  canManage: boolean;
  mayUseDesk: boolean;
  // The Sammel-Freigabe (§3.1.6): the box stands only at a waiting row of a manager.
  selected: boolean;
  onToggleSelect: (deviceId: string) => void;
  // The device whose state question is open; null while none is.
  confirming: string | null;
  onAskToggle: (deviceId: string) => void;
  onConfirmToggle: (device: AdminDeviceRow, state: 'active' | 'disabled') => void;
  onCancelToggle: (deviceId: string, state: string) => void;
  unassignAsking: boolean;
  onAskUnassign: (deviceId: string) => void;
  onConfirmUnassign: (device: AdminDeviceRow) => void;
  onCancelUnassign: (deviceId: string) => void;
};
// The ids the focus finds the row's buttons by: state button after the change, Zuruecknehmen on failure.
export const actionButtonId = (deviceId: string): string => `geraete-aktion-${deviceId}`;
export const unassignButtonId = (deviceId: string): string => `geraete-zuruecknehmen-${deviceId}`;

// One row of the device list. What a row says and offers was the middle of the panel; it stands here alone so
// that the panel keeps to its orchestration (§3.3). The words and the classes are the ones of before.
export function DevicesRow({
  device, compatibleTenants, selectedTenant, onTenantChange, onAssign, busy, canManage, mayUseDesk,
  selected, onToggleSelect, confirming, onAskToggle, onConfirmToggle, onCancelToggle,
  unassignAsking, onAskUnassign, onConfirmUnassign, onCancelUnassign,
}: Props) {
  const badge = statusBadge(device);
  const step = nextStep(device, canManage);
  const isBusy = busy;
  const isConfirming = confirming === device.id;

  return (
    <tr role="row">
      {/* The checkbox of the Sammel-Freigabe: only a waiting device can be assigned, so only it has one. */}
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
        <div className="inline-actions">
          <span className={badge.className}>{badge.label}</span>
          {device.addressChanged ? <span className="pill pill-danger">⚠ Adresse geändert</span> : null}
        </div>
        {step ? (
          <div className="cell-sub">
            {step.lead} <span className="cell-step">{step.todo}</span>
          </div>
        ) : null}
      </td>
      <td role="cell">
        {/* The host name leads to the device: the page that reads it exactly (§3.2.1, AT-W6-32). */}
        <div className="cell-primary">
          <Link href={`/geraete/${device.id}`} title="Dieses Gerät ansehen">
            {device.hostname || 'Unbenanntes System'}
          </Link>
        </div>
        {device.os || device.clientVersion ? (
          <div className="cell-sub devices-facts">
            {device.os ? <span>{device.os}</span> : null}
            {device.clientVersion ? <span className="devices-nowrap">RustDesk {device.clientVersion}</span> : null}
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
              onChange={(e) => onTenantChange(device.id, e.target.value)}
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
              onClick={() => onAssign(device)}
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
      {mayUseDesk || canManage ? (
        <td role="cell" data-label="Aktionen">
          <div className="inline-actions">
            {mayUseDesk ? (
              <Link href="/steuerpult" className="btn btn-sm">
                <Icon name="headset" /> Steuerpult
              </Link>
            ) : null}
            {/* The lock only where the rule allows it (lockRule.ts): the console would refuse the rest. */}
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
