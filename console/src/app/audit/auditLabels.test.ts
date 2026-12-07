import { describe, expect, it } from 'vitest';
import {
  EMPTY_FILTER,
  actionName,
  actorName,
  describeAnchor,
  describeBreak,
  describeEntry,
  describeFilter,
  kindName,
} from './auditLabels';

// Every action the ledger writers store, as they write it (features/**, src/cli).
const STORED_ACTIONS = [
  'tenant_add', 'device_assign', 'device_enable', 'device_disable',
  'person_add', 'person_enable', 'person_disable', 'person_role_change',
  'passkey_add', 'passkey_reset', 'recovery_codes_created', 'recovery',
  'hardware_key_exception', 'audit_export',
  'sso_login_denied', 'sso_person_provisioned', 'sso_login',
  'connection', 'file', 'alarm',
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

  it('names the device and the tenant of an assignment', () => {
    const payload = { device: { id: 'd1', rustdesk_id: '410200301' }, tenant: { id: 't1', name: 'Alpenwerk AG' } };
    expect(describeEntry({ actionType: 'device_assign', payload })).toEqual({
      text: 'Gerät zugeordnet: 410200301',
      detail: 'Mandant: Alpenwerk AG',
    });
  });

  it('gives the reason of a refused domain login in words', () => {
    const payload = { type: 'sso_login_denied', reason: 'no_matching_group', subject: 'sub-1' };
    expect(describeEntry({ actionType: 'sso_login_denied', payload })).toEqual({
      text: 'Anmeldung mit Domänenkonto abgelehnt: Person ohne Zuordnung',
      detail: 'Grund: keine passende Gruppe im Domänenkonto',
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

describe('describeAnchor', () => {
  it('names an anchor that fits the chain without a break in its label', () => {
    // Number 0 is in order on an empty chain, where there is nothing to secure.
    expect(describeAnchor({ present: true, seq: '0', createdAt: null, status: 'ok' }, '0')).toMatchObject({ tone: 'ok', label: '✓ Anker #0' });
    expect(describeAnchor({ present: true, seq: '51', createdAt: null, status: 'ok' }, '51')).toMatchObject({
      tone: 'ok',
      label: '✓ Anker #51',
      meta: 'sichert bis Eintrag #51',
    });
  });

  it('gives no green mark to an anchor on number 0 beside entries: it secures none of them', () => {
    expect(describeAnchor({ present: true, seq: '0', createdAt: null, status: 'ok' }, '51')).toMatchObject({
      tone: 'warn',
      label: 'Anker #0',
      meta: 'sichert noch keinen Eintrag',
    });
  });

  it('names a missing anchor and a chain that ends before its anchor', () => {
    expect(describeAnchor({ present: false, seq: null, createdAt: null, status: 'missing' })).toMatchObject({ tone: 'warn', label: 'Kein Anker' });
    expect(describeAnchor({ present: true, seq: '12', createdAt: null, status: 'behind' })).toMatchObject({ tone: 'danger', label: '⚠ Anker #12' });
  });
});

describe('describeBreak', () => {
  it('names the entry and the kind of a break', () => {
    expect(describeBreak({ ok: false, checked: 12, brokenSeq: '12', reason: 'LINK' })).toBe(
      'Eintrag #12: Ein Eintrag verweist nicht auf seinen Vorgänger.',
    );
  });

  it('says nothing about a chain that is whole', () => {
    expect(describeBreak({ ok: true, checked: 12, brokenSeq: null, reason: null })).toBeNull();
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
