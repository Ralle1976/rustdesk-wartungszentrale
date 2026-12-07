// Domain / AD group-to-role mapping for Enterprise OIDC SSO (Entra ID, ADFS, Keycloak, LDAP-synced IdP).
// Security invariants:
// 1. Fail-closed: unknown or missing groups grant NO access (returns null).
// 2. Owner protection: SSO can NEVER map to 'owner' (blocked both at config parse time and resolution time).
// 3. Deterministic precedence: admin > technician > auditor when a user belongs to multiple mapped groups.

export const SSO_ALLOWED_ROLES = ['admin', 'technician', 'auditor'] as const;
export type SsoRole = (typeof SSO_ALLOWED_ROLES)[number];

const ROLE_PRIORITY: Record<SsoRole, number> = {
  admin: 3,
  technician: 2,
  auditor: 1,
};

export type GroupRoleMap = ReadonlyMap<string, SsoRole>;

export class GroupMappingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GroupMappingError';
  }
}

function validateTargetRole(rawRole: string, groupKey: string): SsoRole {
  const normalized = rawRole.trim().toLowerCase();
  if (normalized === 'owner') {
    throw new GroupMappingError(`SSO_GROUP_ROLE_MAP darf die Rolle "owner" niemals zuweisen (Gruppe "${groupKey}").`);
  }
  if (!(SSO_ALLOWED_ROLES as readonly string[]).includes(normalized)) {
    throw new GroupMappingError(
      `Ungültige Zielrolle "${rawRole}" in SSO_GROUP_ROLE_MAP (erlaubt: admin, technician, auditor).`,
    );
  }
  return normalized as SsoRole;
}

// Accepts either JSON object (e.g. {"CN=Wartung-Admins,OU=Groups,DC=corp,DC=local":"admin"})
// or comma-separated key=role pairs (e.g. "Wartung-Admins=admin,Wartung-Tech=technician,Wartung-Audit=auditor").
export function parseGroupRoleMap(raw: string | undefined): GroupRoleMap {
  if (!raw || raw.trim() === '') {
    throw new GroupMappingError('SSO_GROUP_ROLE_MAP muss mindestens eine Gruppenzuordnung enthalten.');
  }
  const trimmed = raw.trim();
  const map = new Map<string, SsoRole>();

  if (trimmed.startsWith('{')) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      throw new GroupMappingError('SSO_GROUP_ROLE_MAP ist kein gültiges JSON-Objekt.');
    }
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      throw new GroupMappingError('SSO_GROUP_ROLE_MAP muss ein JSON-Objekt aus Gruppe -> Rolle sein.');
    }
    for (const [group, role] of Object.entries(parsed as Record<string, unknown>)) {
      const cleanGroup = group.trim();
      if (cleanGroup === '' || typeof role !== 'string') {
        throw new GroupMappingError('SSO_GROUP_ROLE_MAP enthält einen ungültigen Eintrag.');
      }
      map.set(cleanGroup.toLowerCase(), validateTargetRole(role, cleanGroup));
    }
  } else {
    for (const part of trimmed.split(',')) {
      const entry = part.trim();
      if (entry === '') continue;
      const eqIndex = entry.lastIndexOf('=');
      if (eqIndex <= 0 || eqIndex === entry.length - 1) {
        throw new GroupMappingError(`Ungültiger Eintrag "${entry}" in SSO_GROUP_ROLE_MAP (Format: Gruppe=Rolle).`);
      }
      const group = entry.slice(0, eqIndex).trim();
      const role = entry.slice(eqIndex + 1).trim();
      if (group === '') {
        throw new GroupMappingError('SSO_GROUP_ROLE_MAP enthält einen leeren Gruppennamen.');
      }
      map.set(group.toLowerCase(), validateTargetRole(role, group));
    }
  }

  if (map.size === 0) {
    throw new GroupMappingError('SSO_GROUP_ROLE_MAP darf nicht leer sein.');
  }
  return map;
}

// Extracts group/role identifiers from standard OIDC claims (Entra ID, ADFS, Keycloak, LDAP).
// Handles both string arrays and single strings (some ADFS rules emit a string when there is one group).
export function extractClaimGroups(
  claims: Readonly<Record<string, unknown>>,
  claimNames: readonly string[] = ['groups', 'roles'],
): string[] {
  const result = new Set<string>();
  for (const name of claimNames) {
    const value = claims[name];
    if (typeof value === 'string') {
      const clean = value.trim();
      if (clean !== '') result.add(clean);
    } else if (Array.isArray(value)) {
      for (const item of value) {
        if (typeof item === 'string') {
          const clean = item.trim();
          if (clean !== '') result.add(clean);
        }
      }
    }
  }
  return Array.from(result);
}

export type RoleResolution = {
  role: SsoRole;
  matchedGroups: string[];
};

// Fail-closed resolution: returns null if no claim group matches an allowed non-owner role.
export function resolveRoleFromClaims(
  claims: Readonly<Record<string, unknown>>,
  groupRoleMap: GroupRoleMap,
  claimNames: readonly string[] = ['groups', 'roles'],
): RoleResolution | null {
  const groups = extractClaimGroups(claims, claimNames);
  let bestRole: SsoRole | null = null;
  const matchedGroups: string[] = [];

  for (const group of groups) {
    const mapped = groupRoleMap.get(group.toLowerCase());
    if (!mapped) continue;
    // Defense-in-depth: never return owner even if a caller bypassed parseGroupRoleMap.
    if (!(SSO_ALLOWED_ROLES as readonly string[]).includes(mapped)) continue;
    matchedGroups.push(group);
    if (bestRole === null || ROLE_PRIORITY[mapped] > ROLE_PRIORITY[bestRole]) {
      bestRole = mapped;
    }
  }

  if (bestRole === null) return null;
  return { role: bestRole, matchedGroups };
}
