import type { AdminUserRow } from '../../features/admin/users';
import type { AdminSsoLink } from '../../features/admin/ssoLinks';
import { STATE_NAMES, roleLabel, type AnyRole } from '../../features/auth/keyrule';

export type InviteRole = Exclude<AnyRole, 'owner'>;

// The roles an invitation or a change of role can give. Both read-only roles are called "Auditor"; they differ only in
// the export of the audit log (keyrule.ts, mayExportAudit), which the two names say.
export const ASSIGNABLE_ROLES: readonly { value: InviteRole; label: string }[] = [
  { value: 'admin', label: 'Admin' },
  { value: 'technician', label: 'Techniker' },
  { value: 'auditor', label: 'Auditor mit Export' },
  { value: 'observer', label: 'Auditor ohne Export' },
];

export function assignableLabel(role: string): string {
  return ASSIGNABLE_ROLES.find((entry) => entry.value === role)?.label ?? roleLabel(role);
}

export function statePill(state: AdminUserRow['state']): { className: string; label: string } {
  if (state === 'active') return { className: 'pill pill-ok', label: `● ${STATE_NAMES.active}` };
  if (state === 'invited') return { className: 'pill pill-warn', label: `◐ ${STATE_NAMES.invited}` };
  return { className: 'pill pill-danger', label: `✕ ${STATE_NAMES.disabled}` };
}

// The search goes over the name, the role, the mail addresses and the provider of the domain links.
export function matchesSearch(user: AdminUserRow, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (q === '') return true;
  const hay = [
    user.name,
    assignableLabel(user.role),
    ...user.ssoLinks.map((link) => `${link.email ?? ''} ${link.provider}`),
  ]
    .join(' ')
    .toLowerCase();
  return hay.includes(q);
}

export type AccountAction = {
  kind: 'lock' | 'withdraw' | 'activate';
  label: string;
  // The question the admin answers before the action runs; empty when there is nothing to ask.
  question: string;
  // Set when the state of the account forbids the action; the row then shows the reason instead of a failing call.
  reason: string;
};

// What a row offers for the state of an account. The reasons repeat the refusals of features/admin/userActions.ts
// (changeUserState) and of the registration (features/persons/register.ts).
export function accountAction(
  user: Pick<AdminUserRow, 'name' | 'state' | 'passkeyCount' | 'ssoLinks' | 'openWordCount'>,
): AccountAction {
  if (user.state === 'invited') {
    return {
      kind: 'withdraw',
      label: 'Einladung zurückziehen',
      question: `Einladung von „${user.name}“ zurückziehen? Das Einrichtungswort wird ungültig und das Konto gilt als gesperrt.`,
      reason: '',
    };
  }
  if (user.state === 'disabled') {
    const hasLogin = user.passkeyCount > 0 || user.ssoLinks.some((link) => link.revokedAt === null);
    // An open word is a way back as well: the account can be activated with it, and the word then registers the key.
    const canActivate = hasLogin || user.openWordCount > 0;
    return {
      kind: 'activate',
      label: 'Aktivieren',
      question: '',
      reason: canActivate ? '' : 'Ohne Passkey, Domänen-SSO oder offenes Einrichtungswort nicht möglich.',
    };
  }
  return {
    kind: 'lock',
    label: 'Sperren',
    question: `„${user.name}“ sperren? Alle Sitzungen werden beendet, eine Anmeldung ist dann nicht mehr möglich.`,
    reason: '',
  };
}

export type WordAction = { label: string; question: string; reason: string };

// The second action of a row: a new word. For an account without a key that is the invitation again, otherwise the
// reset of the key.
export function wordAction(user: Pick<AdminUserRow, 'name' | 'state' | 'passkeyCount' | 'ssoLinks'>): WordAction {
  if (user.state === 'disabled') {
    const hasLogin = user.passkeyCount > 0 || user.ssoLinks.some((link) => link.revokedAt === null);
    if (!hasLogin) {
      // A locked account without a key and without a domain link has no other way back: the new word is it. The
      // account stays locked until it is activated, and the activation is checked against the open word.
      return { label: 'Neues Einrichtungswort', question: '', reason: '' };
    }
    return {
      label: 'Neues Einrichtungswort',
      question: '',
      reason: 'Erst entsperren: Ein gesperrtes Konto kann ein Einrichtungswort nicht einlösen.',
    };
  }
  if (user.passkeyCount > 0) {
    return {
      label: 'Zugang zurücksetzen (Passkey erneuern)',
      question: `Passkey von „${user.name}“ zurücksetzen? Alle Schlüssel werden entzogen und alle Sitzungen beendet. Danach erscheint ein neues Einrichtungswort.`,
      reason: '',
    };
  }
  return { label: 'Neues Einrichtungswort', question: '', reason: '' };
}

export type SsoLinkAction = {
  kind: 'revoke' | 'restore';
  label: string;
  // The question the admin answers before the action runs; empty when there is nothing to ask.
  question: string;
  // Set when the rules forbid the action; the link then shows the reason instead of a failing call.
  reason: string;
};

// What a row offers for one domain link. The reasons repeat the refusals of features/admin/ssoActions.ts
// (revokeSsoLink, restoreSsoLink) and of the SSO callback: the owner keeps the recovery code, and nobody cuts or
// restores their own way in.
export function ssoLinkAction(
  user: Pick<AdminUserRow, 'name' | 'role' | 'passkeyCount' | 'openWordCount' | 'ssoLinks'>,
  link: AdminSsoLink,
  isSelf: boolean,
): SsoLinkAction {
  if (link.revokedAt !== null) {
    return {
      kind: 'restore',
      label: 'Wiederherstellen',
      question: '',
      reason: isSelf ? 'Die eigene Verknüpfung stellt ein anderer Admin wieder her.' : '',
    };
  }
  if (user.role === 'owner') {
    return {
      kind: 'revoke',
      label: 'Entziehen',
      question: '',
      reason: 'Der Zugang des Eigentümers wird nicht über die Konsole entzogen.',
    };
  }
  if (isSelf) {
    return { kind: 'revoke', label: 'Entziehen', question: '', reason: 'Die eigene Verknüpfung entzieht ein anderer Admin.' };
  }
  const otherActive = user.ssoLinks.some((other) => other.id !== link.id && other.revokedAt === null);
  if (user.passkeyCount === 0 && !otherActive && user.openWordCount === 0) {
    return {
      kind: 'revoke',
      label: 'Entziehen',
      question: '',
      reason: 'Letzter Weg hinein: erst einen Passkey anlegen oder ein Einrichtungswort ausgeben.',
    };
  }
  return {
    kind: 'revoke',
    label: 'Entziehen',
    question: `„${link.provider}“ von „${user.name}“ entziehen? Alle Sitzungen werden beendet, eine Anmeldung über dieses Domänenkonto ist danach nicht mehr möglich.`,
    reason: '',
  };
}
