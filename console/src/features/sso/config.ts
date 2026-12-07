import { readConsole } from '../../lib/origin';
import { GroupMappingError, parseGroupRoleMap, type GroupRoleMap } from './groupMapping';

export type SsoConfig = {
  providerName: string;
  issuerUrl: string;
  clientId: string;
  clientSecret: string | null;
  redirectUri: string;
  scopes: string;
  groupsClaims: readonly string[];
  groupRoleMap: GroupRoleMap;
  stepUpPasskey: boolean;
};

export type SsoPublicStatus = {
  enabled: boolean;
  configured: boolean;
  providerName: string;
  issuerHost: string | null;
  groupMappingCount: number;
  stepUpPasskey: boolean;
  groupsClaims: string[];
};

export class SsoConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SsoConfigError';
  }
}

function validateEndpointUrl(raw: string, envName: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new SsoConfigError(`${envName} muss eine gültige URL sein.`);
  }
  const isLocal = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && isLocal)) {
    throw new SsoConfigError(`${envName} muss https:// verwenden (http:// nur für localhost/127.0.0.1).`);
  }
  if (url.username !== '' || url.password !== '') {
    throw new SsoConfigError(`${envName} darf keine Zugangsdaten in der URL enthalten.`);
  }
  return url;
}

function isExplicitlyDisabled(source: Partial<NodeJS.ProcessEnv>): boolean {
  const flag = source.SSO_ENABLED?.trim().toLowerCase();
  return flag === '0' || flag === 'false' || flag === 'off';
}

function isExplicitlyEnabled(source: Partial<NodeJS.ProcessEnv>): boolean {
  const flag = source.SSO_ENABLED?.trim().toLowerCase();
  return flag === '1' || flag === 'true' || flag === 'on';
}

// Returns null when SSO is disabled or unconfigured (zero-breakage for passkey-only deployments).
// Throws SsoConfigError if SSO is enabled/partially configured with invalid parameters.
export function readSsoConfig(source: Partial<NodeJS.ProcessEnv> = process.env): SsoConfig | null {
  if (isExplicitlyDisabled(source)) return null;

  const issuerRaw = source.SSO_ISSUER_URL?.trim() ?? '';
  const clientId = source.SSO_CLIENT_ID?.trim() ?? '';

  if (!isExplicitlyEnabled(source) && issuerRaw === '' && clientId === '') {
    return null;
  }

  if (issuerRaw === '') {
    throw new SsoConfigError('SSO_ISSUER_URL fehlt für aktiviertes Domänen-SSO.');
  }
  if (clientId === '') {
    throw new SsoConfigError('SSO_CLIENT_ID fehlt für aktiviertes Domänen-SSO.');
  }

  const issuer = validateEndpointUrl(issuerRaw, 'SSO_ISSUER_URL');
  const normalizedIssuer = issuer.toString().replace(/\/+$/, '');

  const redirectRaw = source.SSO_REDIRECT_URI?.trim();
  let redirectUri: string;
  if (redirectRaw) {
    redirectUri = validateEndpointUrl(redirectRaw, 'SSO_REDIRECT_URI').toString();
  } else {
    const consoleOrigin = readConsole(source).origin;
    redirectUri = `${consoleOrigin}/api/auth/sso/callback`;
  }

  const providerName = (source.SSO_PROVIDER_NAME?.trim() || 'Domänen-SSO').slice(0, 64);
  const clientSecret = source.SSO_CLIENT_SECRET?.trim() || null;
  const scopesRaw = source.SSO_SCOPES?.trim() || 'openid profile email';
  const scopeSet = new Set(scopesRaw.split(/\s+/).filter(Boolean));
  scopeSet.add('openid');
  const scopes = Array.from(scopeSet).join(' ');

  const claimsRaw = source.SSO_GROUPS_CLAIM?.trim() || 'groups,roles';
  const groupsClaims = claimsRaw
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
  if (groupsClaims.length === 0) {
    throw new SsoConfigError('SSO_GROUPS_CLAIM darf nicht leer sein.');
  }

  const groupRoleMap = parseGroupRoleMap(source.SSO_GROUP_ROLE_MAP);

  const stepUpRaw = source.SSO_STEP_UP_PASSKEY?.trim().toLowerCase();
  if (stepUpRaw !== undefined && stepUpRaw !== '' && !['0', '1', 'true', 'false'].includes(stepUpRaw)) {
    throw new SsoConfigError('SSO_STEP_UP_PASSKEY muss 0 oder 1 sein.');
  }
  const stepUpPasskey = stepUpRaw !== '0' && stepUpRaw !== 'false';

  return {
    providerName,
    issuerUrl: normalizedIssuer,
    clientId,
    clientSecret,
    redirectUri,
    scopes,
    groupsClaims,
    groupRoleMap,
    stepUpPasskey,
  };
}

// Secret-free status summary for /anmeldung, /server and GET /api/auth/sso/status.
export function getSsoPublicStatus(source: Partial<NodeJS.ProcessEnv> = process.env): SsoPublicStatus {
  try {
    const config = readSsoConfig(source);
    if (!config) {
      return {
        enabled: false,
        configured: false,
        providerName: 'Domänen-SSO',
        issuerHost: null,
        groupMappingCount: 0,
        stepUpPasskey: true,
        groupsClaims: ['groups', 'roles'],
      };
    }
    return {
      enabled: true,
      configured: true,
      providerName: config.providerName,
      issuerHost: new URL(config.issuerUrl).host,
      groupMappingCount: config.groupRoleMap.size,
      stepUpPasskey: config.stepUpPasskey,
      groupsClaims: [...config.groupsClaims],
    };
  } catch {
    return {
      enabled: false,
      configured: false,
      providerName: (source.SSO_PROVIDER_NAME?.trim() || 'Domänen-SSO').slice(0, 64),
      issuerHost: null,
      groupMappingCount: 0,
      stepUpPasskey: true,
      groupsClaims: ['groups', 'roles'],
    };
  }
}

// Why the domain sign-in is off, for the server page alone. The sign-in page gets the public status above and learns
// nothing about the settings of the server; the server page says which of the three cases it is. A problem names a
// setting and what is wrong with it. No message holds a secret: the secret of the client is never part of one.
export type SsoOff = { reason: 'off' | 'not_configured' | 'invalid'; problem: string | null };

export function readSsoOff(source: Partial<NodeJS.ProcessEnv> = process.env): SsoOff | null {
  try {
    return readSsoConfig(source)
      ? null
      : { reason: isExplicitlyDisabled(source) ? 'off' : 'not_configured', problem: null };
  } catch (error) {
    const problem =
      error instanceof SsoConfigError || error instanceof GroupMappingError
        ? error.message
        : 'Die Einstellungen der Domänen-Anmeldung konnten nicht gelesen werden.';
    return { reason: 'invalid', problem };
  }
}
