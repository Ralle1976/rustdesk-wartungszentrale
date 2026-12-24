import type { AdminDeviceRow } from '../../features/admin/devices';
import { deviceZoneLabel, type DeviceStatusFilter, type DeviceZoneFilter } from '../../features/devices/deviceList';

// The values are the zones as the devices carry them; the words are the ones the list shows.
export const ZONE_FILTERS: readonly { value: DeviceZoneFilter; label: string }[] = [
  { value: 'all', label: 'Alle Zonen' },
  { value: 'kunden', label: 'Kunden-Zone' },
  { value: 'intern', label: 'Interne Zone' },
];

export const STATUS_FILTERS: readonly { value: DeviceStatusFilter; label: string }[] = [
  { value: 'all', label: 'Alle Status' },
  { value: 'online', label: 'Online' },
  { value: 'pending', label: 'Wartend' },
  { value: 'offline', label: 'Offline / Inaktiv' },
  { value: 'disabled', label: 'Gesperrt' },
];

export function statusBadge(device: Pick<AdminDeviceRow, 'state' | 'onlineStatus'>): { className: string; label: string } {
  if (device.state === 'pending') return { className: 'pill pill-warn', label: '◐ Wartend' };
  if (device.state === 'disabled') return { className: 'pill pill-danger', label: '✕ Gesperrt' };
  if (device.onlineStatus === 'online') return { className: 'pill pill-ok', label: '● Online' };
  if (device.onlineStatus === 'offline') return { className: 'pill pill-neutral', label: '○ Offline' };
  return { className: 'pill pill-neutral', label: '◌ Inaktiv' };
}

// The step a row waits for: the words that name it, and below them what is due. Each line is whole, whatever the
// width of the column: a sentence that breaks by itself ends its first line on an article. Null when the device is
// released and nothing is due.
export type DeviceStep = { lead: string; todo: string };

export function nextStep(device: Pick<AdminDeviceRow, 'state'>, canManage: boolean): DeviceStep | null {
  if (device.state === 'pending') {
    return canManage
      ? { lead: 'Nächster Schritt:', todo: 'Mandanten zuordnen.' }
      : { lead: 'Wartet auf Zuordnung', todo: 'durch einen Admin.' };
  }
  if (device.state === 'disabled') {
    return canManage
      ? { lead: 'Nächster Schritt:', todo: 'Freigeben.' }
      : { lead: 'Wartet auf Freigabe', todo: 'durch einen Admin.' };
  }
  return null;
}

export function zoneLabel(zone: string): string {
  return deviceZoneLabel(zone);
}

// Der Mandanten-Typ in den Worten der Admin-Seiten: „Eigene Geräte" statt des kryptischen intern,
// der Kundenname statt nacktem kunden. Die Zone selbst bleibt für Kompatibilität und Audit-Export erhalten.
export function tenantKindLabel(kind: string | null): string {
  if (kind === 'internal') return 'Eigene Geräte';
  if (kind === 'customer') return 'Kunden';
  return kind ?? 'Kein Mandant';
}

// Der Management-Modus eines Geräts in ehrlichen deutschen Worten: kein Versprechen, das die V2.1 nicht hält.
export function managementModeLabel(mode: string): string {
  if (mode === 'oss_only') return 'Nur OSS-Client';
  if (mode === 'agent') return 'Wartungs-Agent';
  if (mode === 'managed_fork') return 'Managed Fork';
  return mode;
}

// Was der Management-Modus für den Administrator bedeutet: eine ehrliche Anzeige ohne Fake-Buttons.
export function managementModeText(mode: string): string {
  if (mode === 'oss_only') {
    return 'Nur OSS-Client — das Passwort wird nur lokal auf dem Gerät verwaltet. Ein Wartungs-Agent für die Fernwartung ohne OSS-Client folgt mit V2.3.';
  }
  if (mode === 'agent') return 'Wartungs-Agent installiert — Fernwartung auch ohne OSS-Client möglich.';
  if (mode === 'managed_fork') return 'Managed Fork — das Gerät läuft unter einer verwalteten RustDesk-Variante.';
  return `Unbekannter Modus: ${mode}`;
}

// How a message names a device: the host name with the RustDesk-ID, or only the ID when no name arrived.
export function deviceName(device: Pick<AdminDeviceRow, 'hostname' | 'rustdeskId'>): string {
  return device.hostname ? `„${device.hostname}“ (${device.rustdeskId})` : device.rustdeskId;
}

// How the Sammel-Freigabe names a tenant (§3.1.6): names are not unique, so the label carries the zone, the
// number of assigned devices and the ending of the tenant UUID. The ending is not an assumption (AT-W6-29):
// while another tenant shares name, kind, device count and the ending, the label grows until the two differ.
export function tenantLabel(
  tenants: readonly { id: string; kind: string; name: string; deviceCount: number }[],
  tenantId: string,
): string {
  const tenant = tenants.find((t) => t.id === tenantId);
  if (!tenant) return tenantId;
  const rivals = tenants.filter(
    (t) => t.id !== tenantId && t.name === tenant.name && t.kind === tenant.kind && t.deviceCount === tenant.deviceCount,
  );
  const uuid = tenantId.toLowerCase();
  let length = 4;
  // The growth stops at the whole UUID: a rival that matched every digit cannot exist, but the loop must end.
  while (length < uuid.length && rivals.some((r) => r.id.toLowerCase().slice(-length) === uuid.slice(-length))) {
    length = Math.min(length + 4, uuid.length);
  }
  const zone = tenant.kind === 'internal' ? 'Interne Zone' : 'Kunden-Zone';
  const count = `${tenant.deviceCount} ${tenant.deviceCount === 1 ? 'Gerät' : 'Geräte'}`;
  return `${tenant.name} · ${zone} · ${count} · …${uuid.slice(-length)}`;
}

// The question of „Zurücknehmen“ (§4.7), verbatim from the blueprint: where the assignment goes, what the
// device becomes, and the guard that may refuse. The lock line only stands at a disabled device (AT-W7-27):
// an active one loses nothing but the assignment. The tenant is named like everywhere on the page (LR-6);
// when the label finds no tenant, the name of the row stands in.
export function unassignQuestion(
  device: Pick<AdminDeviceRow, 'hostname' | 'rustdeskId' | 'state' | 'tenantId' | 'tenantName'>,
  tenants: readonly { id: string; kind: string; name: string; deviceCount: number }[],
): string {
  const labeled = device.tenantId === null ? null : tenantLabel(tenants, device.tenantId);
  const tenant = labeled !== null && labeled !== device.tenantId ? labeled : device.tenantName ?? 'Mandant';
  const base =
    `Zuordnung von Gerät ${deviceName(device)} an ${tenant} zurücknehmen? Das Gerät ist danach wartend, ` +
    'kann neu zugeordnet werden und meldet keine Sitzungsnachweise mehr.';
  const lock = device.state === 'disabled' ? ' War es gesperrt, wird auch die Sperre aufgehoben.' : '';
  const guard =
    ' Hat das Gerät bereits Sitzungen geführt (Verbindungsnachweise in der Kette), verhindert das die Rücknahme.';
  return base + lock + guard;
}

// The word for one result of a Sammel-Freigabe. The page shows the reason sentence beside it, the entry
// number when the chain holds one, "kein Eintrag" when it does not.
export const BATCH_RESULT_WORDS: Record<string, string> = {
  assigned: 'zugeordnet',
  refused: 'abgewiesen',
  conflict: 'im Konflikt',
  not_found: 'unbekannt',
  invalid: 'ungültig',
  ledger_failed: 'Nachweis nicht geschrieben',
  update_failed: 'Gerät nicht aktualisiert',
  not_attempted: 'nicht versucht',
};

export type BatchMessage = {
  kind: 'notice' | 'error';
  text: string;
  // The link to the entries of the batch: only when the batch can have written one (§3.1.6).
  link: string | null;
  // One line per device: RustDesk-ID, word, sentence, entry.
  lines: string[];
};

// The message of a finished Sammel-Freigabe (§3.1.6): the six counters apart, one line per device, the audit
// link only when the batch can hold entries. It is a success word only when every naming was assigned.
export function batchMessageOf(outcome: {
  batchId: string;
  summary: { assigned: number; unique: number; refused: number; conflict: number; ledgerFailed: number; updateFailed: number; notAttempted: number };
  results: readonly { status: string; rustdeskId?: string; ledgerSeq?: string; reason?: { code: string; message: string } }[];
}): BatchMessage {
  const s = outcome.summary;
  const counters =
    `Zugeordnet ${s.assigned} · Im Konflikt ${s.conflict} · Nachweis nicht geschrieben ${s.ledgerFailed} · ` +
    `Gerät nicht aktualisiert ${s.updateFailed} · Abgewiesen ${s.refused} · Nicht versucht ${s.notAttempted}`;
  const entries = s.assigned + s.conflict + s.updateFailed;
  return {
    kind: s.assigned === s.unique ? 'notice' : 'error',
    text: `Die Sammel-Freigabe ist abgeschlossen. ${counters}.`,
    link: entries > 0 ? `/audit?batch=${outcome.batchId}` : null,
    lines: outcome.results.map((r) => {
      const word = BATCH_RESULT_WORDS[r.status] ?? r.status;
      const entry = r.ledgerSeq ? `Eintrag #${r.ledgerSeq}` : 'kein Eintrag';
      const sentence = r.reason ? ` — ${r.reason.message}` : '';
      return `${r.rustdeskId ?? '?'}: ${word}${sentence} (${entry}).`;
    }),
  };
}
