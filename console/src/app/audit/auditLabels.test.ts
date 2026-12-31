import { describe, expect, it } from 'vitest';
import {
  EMPTY_FILTER,
  actionName,
  actorName,
  describeEntry,
  describeFilter,
  kindName,
} from './auditLabels';

// Every action the ledger writers store, as they write it (features/**, src/cli).
const STORED_ACTIONS = [
  'tenant_add', 'device_assign', 'device_unassign', 'device_enable', 'device_disable', 'device_meta',
  'group_add', 'group_rename', 'group_delete',
  'person_add', 'person_enable', 'person_disable', 'person_role_change',
  'passkey_add', 'passkey_reset', 'recovery_codes_created', 'recovery',
  'hardware_key_exception', 'audit_export', 'session_export', 'device_export',
  'sso_login_denied', 'sso_person_provisioned', 'sso_login', 'sso_link_revoke', 'sso_link_restore',
  'connection', 'file', 'alarm', 'heartbeat',
];

const person = { id: 'p1', name: 'Anna Beispiel', role: 'admin' };

describe('actionName', () => {
  it('names every action the ledger writers store', () => {
    for (const action of STORED_ACTIONS) expect(actionName(action), action).not.toBe(action);
  });

  it('keeps the stored name of an action it does not know', () => {
    expect(actionName('something_new')).toBe('something_new');
  });
});

describe('kindName', () => {
  it('names the two kinds of entry', () => {
    expect(kindName('ADMIN')).toBe('Verwaltung');
    expect(kindName('SESSION')).toBe('Fernwartung');
  });

  it('keeps a kind it does not know', () => {
    expect(kindName('OTHER')).toBe('OTHER');
  });
});

describe('describeEntry', () => {
  it('says what happened and to whom', () => {
    expect(describeEntry({ actionType: 'person_add', payload: { type: 'person_add', person } })).toEqual({
      text: 'Person angelegt: Anna Beispiel',
      detail: 'als Admin',
    });
  });

  it('reads the role names as the users page does', () => {
    expect(describeEntry({ actionType: 'person_role_change', payload: { person, previous_role: 'admin', new_role: 'technician' } })).toEqual({
      text: 'Rolle geändert: Anna Beispiel',
      detail: 'von Admin zu Techniker',
    });
  });

  it('names the two auditor roles apart, where the right to export changes', () => {
    // The export of the audit log is the only difference between the two; a change between them would read as no change.
    const change = (previous_role: string, new_role: string) =>
      describeEntry({ actionType: 'person_role_change', payload: { person, previous_role, new_role } }).detail;
    expect(change('observer', 'auditor')).toBe('von Auditor ohne Export zu Auditor mit Export');
    expect(change('auditor', 'observer')).toBe('von Auditor mit Export zu Auditor ohne Export');
    expect(describeEntry({ actionType: 'person_add', payload: { type: 'person_add', person: { ...person, role: 'auditor' } } }).detail)
      .toBe('als Auditor mit Export');
  });

  it('names the device and the tenant of an assignment', () => {
    const payload = { device: { id: 'd1', rustdesk_id: '410200301' }, tenant: { id: 't1', name: 'Alpenwerk AG' } };
    expect(describeEntry({ actionType: 'device_assign', payload })).toEqual({
      text: 'Gerät zugeordnet: 410200301',
      detail: 'Mandant: Alpenwerk AG',
    });
  });

  it('names the sessions a lock of a person ended', () => {
    expect(describeEntry({ actionType: 'person_disable', payload: { person, sessions_ended: 2 } })).toEqual({
      text: 'Person gesperrt: Anna Beispiel',
      detail: '2 Sitzungen beendet',
    });
    // Without the number the entry stays one line: the lock ended nothing.
    expect(describeEntry({ actionType: 'person_disable', payload: { person } })).toEqual({
      text: 'Person gesperrt: Anna Beispiel',
      detail: null,
    });
  });

  it('gives the reason of a refused domain login in words', () => {
    const payload = { type: 'sso_login_denied', reason: 'no_matching_group', subject: 'sub-1' };
    expect(describeEntry({ actionType: 'sso_login_denied', payload })).toEqual({
      text: 'Anmeldung mit Domänenkonto abgelehnt: Person ohne Zuordnung',
      detail: 'Grund: keine passende Gruppe im Domänenkonto',
    });
  });

  it('names the provider and the ended sessions of a withdrawn domain link', () => {
    const link = { id: 'l1', provider: 'Microsoft Entra ID', issuer: 'https://idp.example/v2.0' };
    expect(describeEntry({ actionType: 'sso_link_revoke', payload: { person, link, sessions_ended: 2 } })).toEqual({
      text: 'Domänen-Verknüpfung entzogen: Anna Beispiel',
      detail: 'Anbieter Microsoft Entra ID · 2 Sitzungen beendet',
    });
    expect(describeEntry({ actionType: 'sso_link_restore', payload: { person, link } })).toEqual({
      text: 'Domänen-Verknüpfung wiederhergestellt: Anna Beispiel',
      detail: 'Anbieter Microsoft Entra ID',
    });
  });

  it('reads the numbers of a connection report as client 1.5.3 sends them', () => {
    const reported = { id: '410200301', action: 'close', type: '1', primary_auth: '2', two_factor: '1', peer_id: '123456789' };
    expect(describeEntry({ actionType: 'connection', payload: { reported } })).toEqual({
      text: 'Fernverbindung beendet: Gerät 410200301',
      detail: 'Dateiübertragung · mit Einmal-Passwort · mit Authentifikator-Code · Gegenstelle 123456789',
    });
  });

  it('calls a connection report without an action a connection set up', () => {
    expect(describeEntry({ actionType: 'connection', payload: { reported: { id: '410200301', type: '9' } } })).toEqual({
      text: 'Fernverbindung aufgebaut: Gerät 410200301',
      detail: 'Art 9',
    });
  });

  it('says when and with what kind of key the hardware key rule was not met', () => {
    const payload = { during: 'login', person, passkey: { aaguid: 'a', device_type: 'multiDevice', backed_up: true } };
    expect(describeEntry({ actionType: 'hardware_key_exception', payload })).toEqual({
      text: 'Ausnahme von der Hardware-Schlüssel-Regel: Anna Beispiel',
      detail: 'beim Anmelden · auf mehrere Geräte übertragbarer Passkey',
    });
  });

  it('names format and size of an export', () => {
    expect(describeEntry({ actionType: 'audit_export', payload: { format: 'csv', row_count: 25 } })).toEqual({
      text: 'Audit-Log exportiert',
      detail: 'CSV · 25 Einträge',
    });
  });

  it('names format and rows of a session export', () => {
    expect(describeEntry({ actionType: 'session_export', payload: { format: 'csv', row_count: 3 } })).toEqual({
      text: 'Sitzungen exportiert',
      detail: 'CSV · 3 Sitzungen',
    });
  });

  it('names the filter a session export was read with', () => {
    // The filter of the sessions page: a RustDesk ID, a zone and days in the zone of the pages. The end of a period
    // is the first instant after its last day, so 23:00 UTC of a winter day ends that day and not the next.
    const payload = {
      format: 'csv',
      row_count: 3,
      filter: { device: '410200301', zone: 'kunden', from: '2026-12-02T23:00:00.000Z', to: '2026-12-04T23:00:00.000Z' },
    };
    expect(describeEntry({ actionType: 'session_export', payload })).toEqual({
      text: 'Sitzungen exportiert',
      detail: 'CSV · 3 Sitzungen · Gerät 410200301 · Zone Kunden · 03.12.2026 bis 04.12.2026',
    });
  });

  it('reads the days of a session export in the zone of the pages, in summer time as well', () => {
    const payload = { format: 'json', row_count: 2, filter: { device: null, zone: 'intern', from: '2026-07-04T22:00:00.000Z', to: '2026-07-05T22:00:00.000Z' } };
    // A period of one day names that day once.
    expect(describeEntry({ actionType: 'session_export', payload })).toEqual({
      text: 'Sitzungen exportiert',
      detail: 'JSON · 2 Sitzungen · Zone Intern · 05.07.2026',
    });
  });

  it('names the one bound a period of a session export has with ab or bis', () => {
    const base = { format: 'csv', row_count: 2 };
    const detail = (filter: Record<string, string>): string | null =>
      describeEntry({ actionType: 'session_export', payload: { ...base, filter } }).detail;
    expect(detail({ from: '2026-12-02T23:00:00.000Z' })).toBe('CSV · 2 Sitzungen · ab 03.12.2026');
    expect(detail({ to: '2026-12-04T23:00:00.000Z' })).toBe('CSV · 2 Sitzungen · bis 04.12.2026');
  });

  it('leaves a period out of a session export whose bound is no date', () => {
    const payload = { format: 'csv', row_count: 2, filter: { from: 'neulich', to: 42 } };
    expect(describeEntry({ actionType: 'session_export', payload })).toEqual({ text: 'Sitzungen exportiert', detail: 'CSV · 2 Sitzungen' });
  });

  it('names the filter a device export was read with', () => {
    expect(
      describeEntry({
        actionType: 'device_export',
        payload: { format: 'json', row_count: 7, filter: { search: 'berlin', zone: 'kunden', status: 'pending' } },
      }),
    ).toEqual({
      text: 'Gerätebestand exportiert',
      detail: 'JSON · 7 Geräte · Zone Kunden-Zone · Status wartend · Suche „berlin“',
    });
    // Without a filter the sentence names the file and its rows, nothing else.
    expect(
      describeEntry({
        actionType: 'device_export',
        payload: { format: 'csv', row_count: 2, filter: { search: null, zone: 'all', status: 'all' } },
      }),
    ).toEqual({ text: 'Gerätebestand exportiert', detail: 'CSV · 2 Geräte' });
  });

  it('keeps the stored name of an action it does not know', () => {
    expect(describeEntry({ actionType: 'something_new', payload: {} })).toEqual({ text: 'something_new', detail: null });
  });
});

describe('actorName', () => {
  it('names the account of the operating system a service account', () => {
    expect(actorName({ actor: 'CLI:root', kind: 'ADMIN' })).toBe('Dienstkonto root');
  });

  it('leaves the name of a person as it is', () => {
    expect(actorName({ actor: 'Anna Beispiel', kind: 'ADMIN' })).toBe('Anna Beispiel');
  });

  it('names the device where nobody acted', () => {
    expect(actorName({ actor: null, kind: 'SESSION' })).toBe('Gerät');
    expect(actorName({ actor: null, kind: 'ADMIN' })).toBe('System');
  });
});

describe('describeFilter', () => {
  it('names nothing for a filter that is empty', () => {
    expect(describeFilter(EMPTY_FILTER)).toEqual([]);
  });

  it('names the filter a search ran with, in words and in the order of the form', () => {
    expect(
      describeFilter({ ...EMPTY_FILTER, kind: 'SESSION', action: 'person_add', actor: ' Anna ', from: '2026-12-03', q: 'ffff' }),
    ).toEqual([
      { label: 'Art', value: 'Fernwartung' },
      { label: 'Aktion', value: 'Person angelegt' },
      { label: 'Ausgeführt von', value: 'Anna' },
      { label: 'Von', value: '03.12.2026' },
      { label: 'Suche', value: 'ffff' },
    ]);
  });
});
