import type { AuditEntryView } from '../../features/audit/service';
import { deviceZoneLabel } from '../../features/devices/deviceList';
import { formatDateInput } from '../../lib/pageTime';
import { assignableLabel } from '../benutzer/users-labels';
import { sessionExportFilter } from './exportFilter';

type Payload = Record<string, unknown>;

// The two kinds of entry, in the words of the page. The filter, the table and the blocks all read them here.
const KIND_NAMES: Record<string, string> = { ADMIN: 'Verwaltung', SESSION: 'Fernwartung' };

export function kindName(kind: string): string {
  return KIND_NAMES[kind] ?? kind;
}

// One name for every action the ledger writers store (devices, groups, persons, auth, sso, the exports). An action
// that is not listed keeps its stored name: an entry must never read as if it were something else.
const ACTION_NAMES: Record<string, string> = {
  tenant_add: 'Mandant angelegt',
  device_assign: 'Gerät zugeordnet',
  device_unassign: 'Zuordnung zurückgenommen',
  device_enable: 'Gerät freigegeben',
  device_disable: 'Gerät gesperrt',
  device_meta: 'Gerät bearbeitet',
  group_add: 'Gruppe angelegt',
  group_rename: 'Gruppe umbenannt',
  group_delete: 'Gruppe gelöscht',
  person_add: 'Person angelegt',
  person_enable: 'Person freigeschaltet',
  person_disable: 'Person gesperrt',
  person_role_change: 'Rolle geändert',
  passkey_add: 'Passkey hinzugefügt',
  passkey_reset: 'Passkey zurückgesetzt',
  recovery_codes_created: 'Wiederherstellungscodes erzeugt',
  recovery: 'Wiederherstellungscode eingelöst',
  hardware_key_exception: 'Ausnahme von der Hardware-Schlüssel-Regel',
  audit_export: 'Audit-Log exportiert',
  session_export: 'Sitzungen exportiert',
  device_export: 'Gerätebestand exportiert',
  sso_login_denied: 'Anmeldung mit Domänenkonto abgelehnt',
  sso_person_provisioned: 'Person aus dem Domänenkonto angelegt',
  sso_login: 'Anmeldung mit Domänenkonto',
  sso_link_revoke: 'Domänen-Verknüpfung entzogen',
  sso_link_restore: 'Domänen-Verknüpfung wiederhergestellt',
  connection: 'Fernverbindung',
  file: 'Dateiübertragung gemeldet',
  alarm: 'Alarm gemeldet',
  heartbeat: 'Adresse geändert',
  // What the query writes when an entry stores no action of its own.
  admin: 'Verwaltung',
  session: 'Fernwartung',
};

export function actionName(action: string): string {
  return ACTION_NAMES[action] ?? action;
}

// What the device sent, in the numbers of client 1.5.3 (features/devices/messages.ts). A number the client may send
// later keeps its value in the sentence.
const CONNECTION_TYPES: Record<string, string> = {
  '0': 'Entfernter Desktop',
  '1': 'Dateiübertragung',
  '2': 'Portweiterleitung',
  '3': 'Kamera-Ansicht',
  '4': 'Terminal',
};
const PRIMARY_AUTH: Record<string, string> = {
  '1': 'per Klick bestätigt',
  '2': 'mit Einmal-Passwort',
  '3': 'mit festem Passwort',
  '4': 'durch Wechsel der Seiten',
};
const SECOND_FACTOR: Record<string, string> = { '1': 'mit Authentifikator-Code', '2': 'über vertrautes Gerät' };
const DURING: Record<string, string> = {
  registration: 'beim Anlegen des Passkeys',
  login: 'beim Anmelden',
  confirmation: 'beim Bestätigen einer Aktion',
};
const DENIED_BECAUSE: Record<string, string> = {
  no_matching_group: 'keine passende Gruppe im Domänenkonto',
  sso_revoked: 'der Zugang über das Domänenkonto wurde entzogen',
  person_disabled: 'die Person ist gesperrt',
};
// The state filter of the device list in one word, as the file's status column names it.
const DEVICE_STATUS_WORDS: Record<string, string> = {
  online: 'online',
  pending: 'wartend',
  offline: 'offline',
  disabled: 'gesperrt',
};
const object = (value: unknown): Payload | null =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Payload) : null;
const text = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null);
const count = (value: unknown): string | null => (typeof value === 'number' ? String(value) : null);
const withTarget = (action: string, target: string | null): string => (target ? `${action}: ${target}` : action);
const joined = (parts: (string | null)[]): string | null =>
  parts.filter((part): part is string => part !== null).join(' · ') || null;
const codeWord = (words: Record<string, string>, code: string | null, name: string): string | null =>
  code === null ? null : (words[code] ?? `${name} ${code}`);

// singleDevice is a key that belongs to one device (keyrule.ts, isBoundKey).
function keyKind(value: unknown): string | null {
  const type = text(object(value)?.device_type);
  if (type === null) return null;
  return type === 'singleDevice' ? 'an ein Gerät gebundener Passkey' : 'auf mehrere Geräte übertragbarer Passkey';
}

// new: a connection knocks. close: it ends. No action: the report after a successful login.
function connectionAction(action: string | null): string {
  if (action === 'new') return 'Fernverbindung angefragt';
  if (action === 'close') return 'Fernverbindung beendet';
  if (action === null) return 'Fernverbindung aufgebaut';
  return 'Fernverbindung';
}

export type EntryText = { text: string; detail: string | null };

// One sentence per entry: what happened, and to whom or to what. The second line says what makes this entry
// different from the others of the same action, where the stored details have something to say.
export function describeEntry(entry: Pick<AuditEntryView, 'actionType' | 'payload'>): EntryText {
  const payload = entry.payload;
  const person = text(object(payload.person)?.name);
  const personRole = text(object(payload.person)?.role);
  const device = text(object(payload.device)?.rustdesk_id) ?? text(object(payload.device)?.id);
  const reported = object(payload.reported);
  const reportedDevice = text(reported?.id);

  switch (entry.actionType) {
    case 'tenant_add':
      return { text: withTarget('Mandant angelegt', text(object(payload.tenant)?.name)), detail: null };
    case 'device_assign':
      return { text: withTarget('Gerät zugeordnet', device), detail: withTarget('Mandant', text(object(payload.tenant)?.name)) };
    case 'device_unassign':
      return { text: withTarget('Zuordnung zurückgenommen', device), detail: withTarget('Mandant', text(object(payload.tenant)?.name)) };
    case 'device_enable':
      return { text: withTarget('Gerät freigegeben', device), detail: null };
    case 'device_disable':
      return { text: withTarget('Gerät gesperrt', device), detail: null };
    case 'person_add':
    case 'sso_person_provisioned': {
      const action = entry.actionType === 'person_add' ? 'Person angelegt' : 'Person aus dem Domänenkonto angelegt';
      return { text: withTarget(action, person), detail: personRole ? `als ${assignableLabel(personRole)}` : null };
    }
    case 'person_enable':
      return { text: withTarget('Person freigeschaltet', person), detail: null };
    case 'person_disable': {
      const ended = count(payload.sessions_ended);
      return { text: withTarget('Person gesperrt', person), detail: ended ? `${ended} Sitzungen beendet` : null };
    }
    case 'person_role_change': {
      const from = text(payload.previous_role);
      const to = text(payload.new_role);
      return {
        text: withTarget('Rolle geändert', person),
        detail: from !== null && to !== null ? `von ${assignableLabel(from)} zu ${assignableLabel(to)}` : null,
      };
    }
    case 'passkey_add':
      return { text: withTarget('Passkey hinzugefügt', person), detail: keyKind(payload.passkey) };
    case 'passkey_reset': {
      const revoked = count(payload.revoked);
      return {
        text: withTarget('Passkey zurückgesetzt', person),
        detail: revoked ? `${revoked} bisherige Passkeys ungültig` : null,
      };
    }
    case 'recovery_codes_created': {
      const made = count(payload.count);
      return { text: withTarget('Wiederherstellungscodes erzeugt', person), detail: made ? `${made} Codes` : null };
    }
    case 'recovery': {
      const left = count(payload.codes_left);
      return { text: withTarget('Wiederherstellungscode eingelöst', person), detail: left ? `${left} Codes übrig` : null };
    }
    case 'hardware_key_exception': {
      const during = text(payload.during);
      return {
        text: withTarget('Ausnahme von der Hardware-Schlüssel-Regel', person),
        detail: joined([during ? (DURING[during] ?? during) : null, keyKind(payload.passkey)]),
      };
    }
    case 'audit_export': {
      const format = text(payload.format)?.toUpperCase() ?? null;
      const rows = count(payload.row_count);
      return { text: 'Audit-Log exportiert', detail: joined([format, rows ? `${rows} Einträge` : null]) };
    }
    case 'session_export': {
      const format = text(payload.format)?.toUpperCase() ?? null;
      const rows = count(payload.row_count);
      return {
        text: 'Sitzungen exportiert',
        detail: joined([format, rows ? `${rows} Sitzungen` : null, ...sessionExportFilter(payload.filter)]),
      };
    }
    case 'device_export': {
      const format = text(payload.format)?.toUpperCase() ?? null;
      const rows = count(payload.row_count);
      const filter = object(payload.filter);
      const zone = text(filter?.zone);
      const status = text(filter?.status);
      const search = text(filter?.search);
      return {
        text: 'Gerätebestand exportiert',
        detail: joined([
          format,
          rows ? `${rows} Geräte` : null,
          zone && zone !== 'all' ? `Zone ${deviceZoneLabel(zone)}` : null,
          status && status !== 'all' ? `Status ${DEVICE_STATUS_WORDS[status] ?? status}` : null,
          search ? `Suche „${search}“` : null,
        ]),
      };
    }
    case 'sso_login_denied': {
      const reason = text(payload.reason);
      return {
        text: withTarget('Anmeldung mit Domänenkonto abgelehnt', person ?? 'Person ohne Zuordnung'),
        detail: withTarget('Grund', reason ? (DENIED_BECAUSE[reason] ?? reason) : null),
      };
    }
    case 'sso_login':
      return {
        text: withTarget('Anmeldung mit Domänenkonto', person),
        detail: payload.step_up_passkey === true
          ? 'kritische Aktionen verlangen eine Passkey-Bestätigung'
          : 'ohne zusätzliche Passkey-Bestätigung',
      };
    case 'sso_link_revoke':
    case 'sso_link_restore': {
      const provider = text(object(payload.link)?.provider);
      const ended = count(payload.sessions_ended);
      const action =
        entry.actionType === 'sso_link_revoke'
          ? 'Domänen-Verknüpfung entzogen'
          : 'Domänen-Verknüpfung wiederhergestellt';
      return {
        text: withTarget(action, person),
        detail: joined([
          provider ? `Anbieter ${provider}` : null,
          entry.actionType === 'sso_link_revoke' && ended ? `${ended} Sitzungen beendet` : null,
        ]),
      };
    }
    case 'connection': {
      const peer = text(reported?.peer_id);
      return {
        text: withTarget(connectionAction(text(reported?.action)), reportedDevice ? `Gerät ${reportedDevice}` : null),
        detail: joined([
          codeWord(CONNECTION_TYPES, text(reported?.type), 'Art'),
          codeWord(PRIMARY_AUTH, text(reported?.primary_auth), 'Freigabe'),
          codeWord(SECOND_FACTOR, text(reported?.two_factor), 'Zweiter Faktor'),
          peer ? `Gegenstelle ${peer}` : null,
        ]),
      };
    }
    case 'file': {
      const files = text(reported?.anzahl_dateien);
      return {
        text: withTarget('Dateiübertragung gemeldet', reportedDevice ? `Gerät ${reportedDevice}` : null),
        detail: files ? `${files} Dateien` : null,
      };
    }
    case 'alarm': {
      const type = text(reported?.typ);
      return {
        text: withTarget('Alarm gemeldet', reportedDevice ? `Gerät ${reportedDevice}` : null),
        detail: type ? `Art ${type}` : null,
      };
    }
    default:
      return { text: actionName(entry.actionType), detail: null };
  }
}

// Who acted. The command line acts under an account of the operating system, stored as CLI:<account>. A report of a
// device has nobody acting: the device itself does.
export function actorName(entry: Pick<AuditEntryView, 'actor' | 'kind'>): string {
  if (entry.actor === null || entry.actor === '') return entry.kind === 'SESSION' ? 'Gerät' : 'System';
  return entry.actor.startsWith('CLI:') ? `Dienstkonto ${entry.actor.slice(4)}` : entry.actor;
}

export type AuditFilterValues = { kind: string; action: string; actor: string; device: string; uuid: string; zone: string; batch: string; from: string; to: string; q: string };
export type NamedValue = { label: string; value: string };

export const EMPTY_FILTER: AuditFilterValues = { kind: '', action: '', actor: '', device: '', uuid: '', zone: '', batch: '', from: '', to: '', q: '' };

// The filter a search ran with, in words. The empty state names it, so that the reader sees why nothing is left.
export function describeFilter(filter: AuditFilterValues): NamedValue[] {
  const rows: NamedValue[] = [];
  const add = (label: string, value: string): void => {
    if (value.trim() !== '') rows.push({ label, value: value.trim() });
  };
  if (filter.kind) rows.push({ label: 'Art', value: kindName(filter.kind) });
  add('Aktion', filter.action ? actionName(filter.action) : '');
  add('Ausgeführt von', filter.actor);
  add('Gerät', filter.device);
  add('Geräte-UUID', filter.uuid);
  add('Zone', filter.zone);
  add('Sammelzuordnung', filter.batch);
  add('Von', filter.from ? formatDateInput(filter.from) : '');
  add('Bis', filter.to ? formatDateInput(filter.to) : '');
  add('Suche', filter.q);
  return rows;
}
