import { assignDevice, setDeviceState, unassignDevice, type AdminDb, type Actor } from '../features/devices/admin';
import { onlineStatus, type OnlineStatus } from '../features/devices/status';
import { listDevices } from '../features/devices/store';
import type { AnchorSource } from '../features/ledger/ledger';
import { table } from './table';

const STATUS: Record<OnlineStatus, string> = { online: 'online', offline: 'offline', silent: 'stumm' };
const dash = (value: string | null): string => value ?? '–';
// Between brackets: an ID is copied whole, and nothing before or after belongs to it.
const id = (value: string): string => `[${value}]`;

export async function deviceList(db: AdminDb): Promise<string> {
  const devices = await listDevices(db.prisma);
  return table(
    ['Zone', 'RustDesk-ID', 'UUID', 'Zustand', 'Status', 'Kunde', 'Name', 'Client', 'Benutzer', 'letzter Kontakt'],
    devices.map((device) => [
      device.zone,
      id(device.rustdesk_id),
      id(device.device_uuid.slice(0, 12)),
      device.state,
      STATUS[onlineStatus(device.last_seen_at)],
      dash(device.tenant?.name ?? null),
      dash(device.hostname),
      dash(device.client_version),
      dash(device.username),
      device.last_seen_at ? device.last_seen_at.toISOString() : '–',
    ]),
  );
}

export async function deviceAssign(
  db: AdminDb,
  command: { rustdeskId: string; uuidPrefix: string; tenant: string },
  actor: Actor,
  anchors: AnchorSource,
): Promise<string> {
  const { ledgerSeq, device } = await assignDevice(db, command, actor, anchors);
  return `Gerät [${device.rustdesk_id}] ist dem Kunden ${command.tenant} zugeordnet (Zustand ${device.state}). Eintrag ${ledgerSeq} in der Protokollkette.`;
}

export async function deviceLock(
  db: AdminDb,
  command: { rustdeskId: string; uuidPrefix: string },
  actor: Actor,
  anchors: AnchorSource,
): Promise<string> {
  const { ledgerSeq, device } = await setDeviceState(db, { ...command, state: 'disabled' }, actor, anchors);
  return `Gerät [${device.rustdesk_id}] ist gesperrt (Zustand disabled). Seine Meldungen nehmen die Endpunkte nicht mehr in die Kette auf. Eintrag ${ledgerSeq} in der Protokollkette.`;
}

export async function deviceUnlock(
  db: AdminDb,
  command: { rustdeskId: string; uuidPrefix: string },
  actor: Actor,
  anchors: AnchorSource,
): Promise<string> {
  const { ledgerSeq, device } = await setDeviceState(db, { ...command, state: 'active' }, actor, anchors);
  return `Gerät [${device.rustdesk_id}] ist freigegeben (Zustand active). Seine Meldungen stehen wieder in der Kette. Eintrag ${ledgerSeq} in der Protokollkette.`;
}

export async function deviceUnassign(
  db: AdminDb,
  command: { rustdeskId: string; uuidPrefix: string },
  actor: Actor,
  anchors: AnchorSource,
): Promise<string> {
  const { ledgerSeq, device } = await unassignDevice(db, command, actor, anchors);
  return `Zuordnung zurückgenommen: Gerät [${device.rustdesk_id}] wartet wieder ohne Kunden (Zustand ${device.state}). War es gesperrt, ist die Sperre mit aufgehoben. Eintrag ${ledgerSeq} in der Protokollkette.`;
}
