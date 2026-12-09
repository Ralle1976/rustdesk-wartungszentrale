// The domain link of a person, as the users page reads it. The groups come from the database as text; a text that is
// no list of groups is no groups, so that a broken row does not take the page down.

export type AdminSsoLink = {
  id: string;
  provider: string;
  issuer: string;
  email: string | null;
  mappedGroups: string[];
  lastLoginAt: string | null;
  revokedAt: string | null;
};

export function parseGroupsJson(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : [];
  } catch {
    return [];
  }
}
