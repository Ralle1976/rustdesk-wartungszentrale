import type { AuditEntryView, AuditIntegrityReport } from '../../features/audit/service';
import { roleLabel } from '../../features/auth/keyrule';
import { formatDateInput } from '../../lib/pageTime';

type Payload = Record<string, unknown>;

// The two kinds of entry, in the words of the page. The filter, the table and the blocks all read them here.
const KIND_NAMES: Record<string, string> = { ADMIN: 'Verwaltung', SESSION: 'Fernwartung' };

export function kindName(kind: string): string {
  return KIND_NAMES[kind] ?? kind;
}

// One name for every action the ledger writers store (devices, persons, auth, sso, the audit export). An action
// that is not listed keeps its stored name: an entry must never read as if it were something else.
const ACTION_NAMES: Record<string, string> = {
  tenant_add: 'Mandant angelegt',
  device_assign: 'Gerät zugeordnet',
  device_enable: 'Gerät freigegeben',
  device_disable: 'Gerät gesperrt',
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
  sso_login_denied: 'Anmeldung mit Domänenkonto abgelehnt',
  sso_person_provisioned: 'Person aus dem Domänenkonto angelegt',
  sso_login: 'Anmeldung mit Domänenkonto',
  connection: 'Fernverbindung',
  file: 'Dateiübertragung gemeldet',
  alarm: 'Alarm gemeldet',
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
const BREAK_REASONS: Record<string, string> = {
  GENESIS: 'Der erste Eintrag verweist nicht auf den Anfang der Kette.',
  GAP: 'Zwischen zwei Einträgen fehlt einer.',
  LINK: 'Ein Eintrag verweist nicht auf seinen Vorgänger.',
  HASH: 'Der Hash eines Eintrags passt nicht zu seinem Inhalt.',
  CANON: 'Die gespeicherten Details stehen in einer anderen Schreibweise als in ihrem Hash.',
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
    case 'device_enable':
      return { text: withTarget('Gerät freigegeben', device), detail: null };
    case 'device_disable':
      return { text: withTarget('Gerät gesperrt', device), detail: null };
    case 'person_add':
    case 'sso_person_provisioned': {
      const action = entry.actionType === 'person_add' ? 'Person angelegt' : 'Person aus dem Domänenkonto angelegt';
      return { text: withTarget(action, person), detail: personRole ? `als ${roleLabel(personRole)}` : null };
    }
    case 'person_enable':
      return { text: withTarget('Person freigeschaltet', person), detail: null };
    case 'person_disable':
      return { text: withTarget('Person gesperrt', person), detail: null };
    case 'person_role_change': {
      const from = text(payload.previous_role);
      const to = text(payload.new_role);
      return {
        text: withTarget('Rolle geändert', person),
        detail: from !== null && to !== null ? `von ${roleLabel(from)} zu ${roleLabel(to)}` : null,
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

// Where the chain is broken, in words. Null when it is not.
export function describeBreak(chain: AuditIntegrityReport['chain']): string | null {
  if (chain.ok || chain.brokenSeq === null) return null;
  return `Eintrag #${chain.brokenSeq}: ${chain.reason === null ? 'unbekannter Fehler' : (BREAK_REASONS[chain.reason] ?? chain.reason)}`;
}

// The anchor is a copy of one chain head kept outside the database (features/ledger/anchor.ts); without one, nothing
// is appended to a chain that has entries. `meta` is the short line under the value, `note` the whole sentence.
// `command` is a command to type where the note has one: it stands as one piece and never breaks between its
// words.
export type AnchorText = {
  tone: 'ok' | 'warn' | 'danger';
  label: string;
  meta: string;
  note: string;
  command?: string;
};

// `headSeq` is the number of the newest entry of the chain. It tells an anchor on number 0 apart: on an empty chain
// it is in order; beside entries it secures none of them, and then no green mark stands beside it.
export function describeAnchor(anchor: AuditIntegrityReport['anchor'], headSeq?: string): AnchorText {
  const seq = anchor.seq === null ? '' : ` #${anchor.seq}`;
  switch (anchor.status) {
    case 'ok':
      if (anchor.seq === '0' && headSeq !== undefined && headSeq !== '0') {
        return {
          tone: 'warn',
          label: 'Anker #0',
          meta: 'sichert noch keinen Eintrag',
          note:
            'Er steht auf Nr. 0 und sichert keinen Eintrag. Die Kette ist bisher nur in der Datenbank gesichert. Einen Anker, der die Einträge sichert, setzen Sie auf dem Server mit diesem Befehl:',
          command: 'npm run cli -- anchor create',
        };
      }
      return {
        tone: 'ok',
        label: `✓ Anker${seq}`,
        meta: anchor.seq === null ? 'stimmt mit der Kette' : `sichert bis Eintrag #${anchor.seq}`,
        note: 'Stimmt mit der Kette überein.',
      };
    case 'missing':
      return {
        tone: 'warn',
        label: 'Kein Anker',
        meta: 'noch nicht gesetzt',
        note: 'Noch keine Sicherung außerhalb der Datenbank. Solange Einträge vorhanden sind, kommt kein neuer hinzu.',
      };
    case 'behind':
      return {
        tone: 'danger',
        label: `⚠ Anker${seq}`,
        meta: 'Kette endet vor dem Anker',
        note: 'Die Kette endet vor dem Anker: Es fehlen Einträge.',
      };
    case 'diverged':
      return {
        tone: 'danger',
        label: `⚠ Anker${seq}`,
        meta: 'passt nicht zur Kette',
        note: 'Der Eintrag am Anker passt nicht zur Kette.',
      };
    default:
      return {
        tone: 'danger',
        label: '⚠ Anker nicht lesbar',
        meta: 'nicht lesbar',
        note: 'Die Anker-Datei ließ sich nicht prüfen.',
      };
  }
}

export type AuditFilterValues = { kind: string; action: string; actor: string; device: string; from: string; to: string; q: string };
export type NamedValue = { label: string; value: string };

export const EMPTY_FILTER: AuditFilterValues = { kind: '', action: '', actor: '', device: '', from: '', to: '', q: '' };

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
  add('Von', filter.from ? formatDateInput(filter.from) : '');
  add('Bis', filter.to ? formatDateInput(filter.to) : '');
  add('Suche', filter.q);
  return rows;
}
