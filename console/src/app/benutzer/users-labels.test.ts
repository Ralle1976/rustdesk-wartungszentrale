import { describe, expect, it } from 'vitest';
import type { AdminUserRow } from '../../features/admin/users';
import { accountAction, assignableLabel, matchesSearch, ssoLinkAction, wordAction } from './users-labels';

const SSO_LINK = { id: 's1', provider: 'ExampleAD', issuer: 'https://sso.example', email: 'lena@example.com', mappedGroups: [], lastLoginAt: null, revokedAt: null };

function user(patch: Partial<AdminUserRow> = {}): AdminUserRow {
  return {
    id: 'p1',
    name: 'Lena Weber',
    role: 'technician',
    state: 'active',
    createdAt: '2026-12-03T02:51:34.000Z',
    passkeyCount: 1,
    recoveryCodesLeft: null,
    activeSessionCount: 0,
    openWordCount: 0,
    ssoLinks: [],
    ...patch,
  };
}

describe('accountAction', () => {
  it('asks before it locks a working account', () => {
    const action = accountAction(user());
    expect(action.kind).toBe('lock');
    expect(action.question).toContain('Lena Weber');
    expect(action.reason).toBe('');
  });

  it('turns the lock of an invitation into its withdrawal', () => {
    const action = accountAction(user({ state: 'invited', passkeyCount: 0 }));
    expect(action.kind).toBe('withdraw');
    expect(action.label).toBe('Einladung zurückziehen');
    expect(action.question).not.toBe('');
  });

  it('activates a locked account with a key, a live domain link or an open word', () => {
    expect(accountAction(user({ state: 'disabled', passkeyCount: 1 })).reason).toBe('');
    expect(accountAction(user({ state: 'disabled', passkeyCount: 0, ssoLinks: [SSO_LINK] })).reason).toBe('');
    expect(accountAction(user({ state: 'disabled', passkeyCount: 0, ssoLinks: [{ ...SSO_LINK, revokedAt: '2026-12-01T00:00:00.000Z' }] })).reason).not.toBe('');
    // An open word is a way back as well: without it the account stays locked and the word is the way out.
    expect(accountAction(user({ state: 'disabled', passkeyCount: 0, openWordCount: 1 })).reason).toBe('');
    expect(accountAction(user({ state: 'disabled', passkeyCount: 0 })).reason).toBe(
      'Ohne Passkey, Domänen-SSO oder offenes Einrichtungswort nicht möglich.',
    );
  });
});

describe('wordAction', () => {
  it('asks before it withdraws keys', () => {
    const action = wordAction(user());
    expect(action.label).toBe('Zugang zurücksetzen (Passkey erneuern)');
    expect(action.question).not.toBe('');
    expect(action.reason).toBe('');
  });

  it('hands out a new word to an account without a key without a question', () => {
    expect(wordAction(user({ state: 'invited', passkeyCount: 0 }))).toEqual({
      label: 'Neues Einrichtungswort',
      question: '',
      reason: '',
    });
  });

  it('hands out the word to a locked account without a way in, and refuses it otherwise', () => {
    // Without a key and without a domain link there is no other way back: the word is it.
    expect(wordAction(user({ state: 'disabled', passkeyCount: 0 }))).toEqual({
      label: 'Neues Einrichtungswort',
      question: '',
      reason: '',
    });
    // With a key the account is unlocked first.
    expect(wordAction(user({ state: 'disabled', passkeyCount: 1 })).reason).not.toBe('');
  });
});

describe('matchesSearch', () => {
  it('finds by name, role, mail address and provider of the domain link', () => {
    const withSso = user({ role: 'observer', ssoLinks: [SSO_LINK] });
    expect(matchesSearch(withSso, '')).toBe(true);
    expect(matchesSearch(withSso, '  weber ')).toBe(true);
    expect(matchesSearch(withSso, 'ohne export')).toBe(true);
    expect(matchesSearch(withSso, 'LENA@EXAMPLE.COM')).toBe(true);
    expect(matchesSearch(withSso, 'examplead')).toBe(true);
    expect(matchesSearch(withSso, 'schulz')).toBe(false);
  });
});

describe('ssoLinkAction', () => {
  it('asks before it withdraws a link and names provider and person', () => {
    const action = ssoLinkAction(user({ ssoLinks: [SSO_LINK] }), SSO_LINK, false);
    expect(action).toMatchObject({ kind: 'revoke', label: 'Entziehen', reason: '' });
    expect(action.question).toContain('ExampleAD');
    expect(action.question).toContain('Lena Weber');
    expect(action.question).toContain('Alle Sitzungen werden beendet');
  });

  it('keeps the owner and the own person out of it', () => {
    expect(ssoLinkAction(user({ role: 'owner', ssoLinks: [SSO_LINK] }), SSO_LINK, false).reason).toContain('Eigentümers');
    expect(ssoLinkAction(user({ ssoLinks: [SSO_LINK] }), SSO_LINK, true).reason).toContain('anderer Admin');
  });

  it('refuses the last way in unless a passkey, another live link or an open word stays', () => {
    const second = { ...SSO_LINK, id: 's2' };
    const solo = user({ passkeyCount: 0, ssoLinks: [SSO_LINK] });
    expect(ssoLinkAction(solo, SSO_LINK, false).reason).toContain('Letzter Weg');
    expect(ssoLinkAction({ ...solo, passkeyCount: 1 }, SSO_LINK, false).reason).toBe('');
    expect(ssoLinkAction({ ...solo, openWordCount: 1 }, SSO_LINK, false).reason).toBe('');
    expect(ssoLinkAction({ ...solo, ssoLinks: [SSO_LINK, second] }, SSO_LINK, false).reason).toBe('');
  });

  it('offers the way back for a withdrawn link', () => {
    const revoked = { ...SSO_LINK, revokedAt: '2026-12-09T10:00:00.000Z' };
    const withRevoked = user({ ssoLinks: [revoked] });
    expect(ssoLinkAction(withRevoked, revoked, false)).toEqual({
      kind: 'restore',
      label: 'Wiederherstellen',
      question: '',
      reason: '',
    });
    expect(ssoLinkAction(withRevoked, revoked, true).reason).toContain('anderer Admin');
  });
});

describe('assignableLabel', () => {
  it('names the owner and both auditor roles', () => {
    expect(assignableLabel('owner')).toBe('Eigentümer');
    expect(assignableLabel('auditor')).toBe('Auditor mit Export');
    expect(assignableLabel('observer')).toBe('Auditor ohne Export');
  });
});
