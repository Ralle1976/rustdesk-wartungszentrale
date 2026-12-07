// The four roles of the design (section 6). The database allows these values plus 'auditor' from stage 3.
export const ROLES = ['owner', 'admin', 'technician', 'observer'] as const;
export type Role = (typeof ROLES)[number];

// All database roles including the enterprise read-only auditor role added in stage 3.
export const ALL_ROLES = ['owner', 'admin', 'technician', 'observer', 'auditor'] as const;
export type AnyRole = (typeof ALL_ROLES)[number];

// The role as the pages name it, in plain words. The read-only role is called "Auditor" as the one of stage 3; the
// two differ only in the export of the audit log (mayExportAudit), which the select of a role says.
export const ROLE_NAMES: Record<Role, string> = { owner: 'Eigentümer', admin: 'Admin', technician: 'Techniker', observer: 'Auditor' };
export const ALL_ROLE_NAMES: Record<AnyRole, string> = {
  ...ROLE_NAMES,
  auditor: 'Auditor',
};

export function roleLabel(role: string): string {
  return (ALL_ROLE_NAMES as Record<string, string>)[role] ?? role;
}

export function isValidRole(role: string): role is AnyRole {
  return (ALL_ROLES as readonly string[]).includes(role);
}

export function isReadOnlyRole(role: string): boolean {
  return role === 'auditor' || role === 'observer';
}

export function mayExportAudit(role: string): boolean {
  return role === 'owner' || role === 'admin' || role === 'auditor';
}

// invited: made, no key yet. active: may sign in. disabled: switched off.
export type PersonState = 'invited' | 'active' | 'disabled';
export const STATE_NAMES: Record<PersonState, string> = { invited: 'eingeladen', active: 'aktiv', disabled: 'gesperrt' };

// The signed facts of a key: the flags for backup eligibility (BE) and backup state (BS) of the authenticator data.
export type KeyFlags = { credentialDeviceType: 'singleDevice' | 'multiDevice'; credentialBackedUp: boolean };

// Bound to one device and not synchronised: BE is not set. The flags are signed by the authenticator; the attachment
// the browser reports is not, so the rule reads these. They exclude synchronising, not software: Windows Hello gives a
// bound key as well. Attestation and an allowlist of authenticators follow in stage 3.
export function isBoundKey(flags: KeyFlags): boolean {
  return flags.credentialDeviceType === 'singleDevice' && flags.credentialBackedUp === false;
}

// owner and admin reach the own devices of the owner (design, section 6), so they need such a key.
export function needsHardwareKey(role: string): boolean {
  return role === 'owner' || role === 'admin';
}

export type KeyVerdict = 'ok' | 'exception' | 'refused';

// What a key means for a role. bound: the registration and, at a sign-in, the assertion both say the key is bound.
// exception: the role needs one, the key is not, and REQUIRE_HARDWARE_KEY is off on this server.
export function keyVerdict(role: string, bound: boolean, requireHardwareKey: boolean): KeyVerdict {
  if (!needsHardwareKey(role) || bound) return 'ok';
  return requireHardwareKey ? 'refused' : 'exception';
}

// Who may change persons and devices: the roles the design gives the administration to. In stage 2C every signed-in
// person reads every page; the limits of a technician to their customers follow in stage 3.
export function mayChange(role: string): boolean {
  return role === 'owner' || role === 'admin';
}
