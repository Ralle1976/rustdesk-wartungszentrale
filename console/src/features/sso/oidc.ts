import {
  constants as cryptoConstants,
  createHash,
  createPublicKey,
  randomBytes,
  timingSafeEqual,
  verify as verifySignature,
  type JsonWebKey,
} from 'node:crypto';
import type { SsoConfig } from './config';

export type FetchLike = typeof fetch;

export type OidcDiscovery = {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  jwks_uri: string;
  userinfo_endpoint?: string;
};

export type JwkKey = JsonWebKey & {
  kid?: string;
  use?: string;
  alg?: string;
  kty: string;
};

export type JwksDocument = {
  keys: JwkKey[];
};

export type IdTokenClaims = {
  iss: string;
  sub: string;
  aud: string | string[];
  exp: number;
  iat?: number;
  nbf?: number;
  nonce?: string;
  azp?: string;
  name?: string;
  preferred_username?: string;
  email?: string;
  groups?: unknown;
  roles?: unknown;
  [key: string]: unknown;
};

export type OidcErrorCode =
  | 'discovery_failed'
  | 'token_exchange_failed'
  | 'jwks_failed'
  | 'invalid_token'
  | 'unsupported_alg'
  | 'jwks_key_missing'
  | 'invalid_signature'
  | 'invalid_issuer'
  | 'invalid_audience'
  | 'expired_token'
  | 'token_not_yet_valid'
  | 'invalid_nonce'
  | 'missing_subject';

export class OidcError extends Error {
  constructor(
    readonly code: OidcErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'OidcError';
  }
}

export type PkcePair = {
  codeVerifier: string;
  codeChallenge: string;
  codeChallengeMethod: 'S256';
};

export function generatePkce(): PkcePair {
  // RFC 7636: 32 random octets -> 43 base64url chars (within 43..128 allowed range).
  const codeVerifier = randomBytes(32).toString('base64url');
  const codeChallenge = createHash('sha256').update(codeVerifier, 'ascii').digest('base64url');
  return { codeVerifier, codeChallenge, codeChallengeMethod: 'S256' };
}

export const generateState = (): string => randomBytes(24).toString('base64url');
export const generateNonce = (): string => randomBytes(24).toString('base64url');

export function constantTimeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

const discoveryCache = new Map<string, { doc: OidcDiscovery; expiresAt: number }>();
const DISCOVERY_TTL_MS = 5 * 60_000;

function normalizeIssuer(value: string): string {
  return value.trim().replace(/\/+$/, '');
}

function assertSafeUrl(raw: unknown, field: string): string {
  if (typeof raw !== 'string' || raw.trim() === '') {
    throw new OidcError('discovery_failed', `OIDC-Discovery fehlt Feld "${field}".`);
  }
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new OidcError('discovery_failed', `OIDC-Discovery Feld "${field}" ist keine gültige URL.`);
  }
  const isLocal = parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';
  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && isLocal)) {
    throw new OidcError('discovery_failed', `OIDC-Discovery Feld "${field}" muss https:// verwenden.`);
  }
  return parsed.toString();
}

export async function discoverOidc(
  issuerUrl: string,
  fetcher: FetchLike = fetch,
  now = Date.now(),
): Promise<OidcDiscovery> {
  const base = normalizeIssuer(issuerUrl);
  const cached = discoveryCache.get(base);
  if (cached && cached.expiresAt > now) return cached.doc;

  const url = `${base}/.well-known/openid-configuration`;
  let response: Response;
  try {
    response = await fetcher(url, {
      method: 'GET',
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(8_000),
    });
  } catch {
    throw new OidcError('discovery_failed', 'OIDC-Discovery-Endpunkt ist nicht erreichbar.');
  }
  if (!response.ok) {
    throw new OidcError('discovery_failed', `OIDC-Discovery fehlgeschlagen (HTTP ${response.status}).`);
  }
  let raw: Record<string, unknown>;
  try {
    raw = (await response.json()) as Record<string, unknown>;
  } catch {
    throw new OidcError('discovery_failed', 'OIDC-Discovery lieferte kein gültiges JSON.');
  }

  const issuer = assertSafeUrl(raw.issuer, 'issuer');
  if (normalizeIssuer(issuer) !== base) {
    throw new OidcError('discovery_failed', 'OIDC-Discovery Issuer stimmt nicht mit SSO_ISSUER_URL überein.');
  }
  const doc: OidcDiscovery = {
    issuer: normalizeIssuer(issuer),
    authorization_endpoint: assertSafeUrl(raw.authorization_endpoint, 'authorization_endpoint'),
    token_endpoint: assertSafeUrl(raw.token_endpoint, 'token_endpoint'),
    jwks_uri: assertSafeUrl(raw.jwks_uri, 'jwks_uri'),
    userinfo_endpoint: typeof raw.userinfo_endpoint === 'string' ? assertSafeUrl(raw.userinfo_endpoint, 'userinfo_endpoint') : undefined,
  };
  discoveryCache.set(base, { doc, expiresAt: now + DISCOVERY_TTL_MS });
  return doc;
}

export function clearDiscoveryCache(): void {
  discoveryCache.clear();
}

export function buildAuthorizationUrl(
  config: SsoConfig,
  discovery: OidcDiscovery,
  params: { state: string; nonce: string; codeChallenge: string },
): string {
  const url = new URL(discovery.authorization_endpoint);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('client_id', config.clientId);
  url.searchParams.set('redirect_uri', config.redirectUri);
  url.searchParams.set('scope', config.scopes);
  url.searchParams.set('state', params.state);
  url.searchParams.set('nonce', params.nonce);
  url.searchParams.set('code_challenge', params.codeChallenge);
  url.searchParams.set('code_challenge_method', 'S256');
  return url.toString();
}

export type TokenExchangeResult = {
  idToken: string;
  accessToken: string | null;
  tokenType: string | null;
};

export async function exchangeCodeForTokens(
  config: SsoConfig,
  discovery: OidcDiscovery,
  params: { code: string; codeVerifier: string },
  fetcher: FetchLike = fetch,
): Promise<TokenExchangeResult> {
  const form = new URLSearchParams();
  form.set('grant_type', 'authorization_code');
  form.set('code', params.code);
  form.set('redirect_uri', config.redirectUri);
  form.set('client_id', config.clientId);
  form.set('code_verifier', params.codeVerifier);
  if (config.clientSecret) {
    form.set('client_secret', config.clientSecret);
  }

  let response: Response;
  try {
    response = await fetcher(discovery.token_endpoint, {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        accept: 'application/json',
      },
      body: form.toString(),
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    throw new OidcError('token_exchange_failed', 'Token-Endpunkt des Identity Providers ist nicht erreichbar.');
  }

  if (!response.ok) {
    throw new OidcError('token_exchange_failed', `Token-Austausch fehlgeschlagen (HTTP ${response.status}).`);
  }

  let body: Record<string, unknown>;
  try {
    body = (await response.json()) as Record<string, unknown>;
  } catch {
    throw new OidcError('token_exchange_failed', 'Token-Endpunkt lieferte kein gültiges JSON.');
  }

  if (typeof body.id_token !== 'string' || body.id_token.trim() === '') {
    throw new OidcError('token_exchange_failed', 'Token-Antwort enthält kein id_token.');
  }
  return {
    idToken: body.id_token,
    accessToken: typeof body.access_token === 'string' ? body.access_token : null,
    tokenType: typeof body.token_type === 'string' ? body.token_type : null,
  };
}

export async function fetchJwks(jwksUri: string, fetcher: FetchLike = fetch): Promise<JwksDocument> {
  let response: Response;
  try {
    response = await fetcher(jwksUri, {
      method: 'GET',
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(8_000),
    });
  } catch {
    throw new OidcError('jwks_failed', 'JWKS-Endpunkt ist nicht erreichbar.');
  }
  if (!response.ok) {
    throw new OidcError('jwks_failed', `JWKS-Abruf fehlgeschlagen (HTTP ${response.status}).`);
  }
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw new OidcError('jwks_failed', 'JWKS-Antwort ist kein gültiges JSON.');
  }
  if (typeof body !== 'object' || body === null || !Array.isArray((body as { keys?: unknown }).keys)) {
    throw new OidcError('jwks_failed', 'JWKS-Dokument enthält kein keys-Array.');
  }
  return body as JwksDocument;
}

type AlgSpec = {
  hash: string | null;
  kty: string;
  padding?: number;
  saltLength?: number;
  dsaEncoding?: 'ieee-p1363';
};

// Strictly asymmetric JWS algorithms; 'none' and symmetric HS* algorithms are deliberately excluded.
const ALLOWED_ALGS: Readonly<Record<string, AlgSpec>> = {
  RS256: { hash: 'sha256', kty: 'RSA' },
  RS384: { hash: 'sha384', kty: 'RSA' },
  RS512: { hash: 'sha512', kty: 'RSA' },
  PS256: { hash: 'sha256', kty: 'RSA', padding: cryptoConstants.RSA_PKCS1_PSS_PADDING, saltLength: 32 },
  PS384: { hash: 'sha384', kty: 'RSA', padding: cryptoConstants.RSA_PKCS1_PSS_PADDING, saltLength: 48 },
  PS512: { hash: 'sha512', kty: 'RSA', padding: cryptoConstants.RSA_PKCS1_PSS_PADDING, saltLength: 64 },
  ES256: { hash: 'sha256', kty: 'EC', dsaEncoding: 'ieee-p1363' },
  ES384: { hash: 'sha384', kty: 'EC', dsaEncoding: 'ieee-p1363' },
  ES512: { hash: 'sha512', kty: 'EC', dsaEncoding: 'ieee-p1363' },
  EdDSA: { hash: null, kty: 'OKP' },
};

function decodeBase64UrlJson(segment: string): Record<string, unknown> {
  if (!/^[A-Za-z0-9_-]+$/.test(segment)) {
    throw new OidcError('invalid_token', 'ID-Token enthält ungültiges Base64url-Segment.');
  }
  try {
    const parsed = JSON.parse(Buffer.from(segment, 'base64url').toString('utf8')) as unknown;
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      throw new OidcError('invalid_token', 'ID-Token-Segment ist kein JSON-Objekt.');
    }
    return parsed as Record<string, unknown>;
  } catch (error) {
    if (error instanceof OidcError) throw error;
    throw new OidcError('invalid_token', 'ID-Token konnte nicht als JSON dekodiert werden.');
  }
}

export type VerifyIdTokenOptions = {
  issuer: string;
  audience: string;
  expectedNonce: string;
  jwks: JwksDocument;
  nowSeconds?: number;
  clockSkewSeconds?: number;
};

export function verifyIdToken(idToken: string, options: VerifyIdTokenOptions): IdTokenClaims {
  const parts = idToken.split('.');
  if (parts.length !== 3) {
    throw new OidcError('invalid_token', 'ID-Token hat kein gültiges JWS-Format.');
  }
  const [headerPart, payloadPart, signaturePart] = parts;
  if (!headerPart || !payloadPart || !signaturePart || !/^[A-Za-z0-9_-]+$/.test(signaturePart)) {
    throw new OidcError('invalid_token', 'ID-Token ist unvollständig oder ungültig kodiert.');
  }

  const header = decodeBase64UrlJson(headerPart);
  const alg = typeof header.alg === 'string' ? header.alg : '';
  const algSpec = ALLOWED_ALGS[alg];
  if (!algSpec) {
    throw new OidcError('unsupported_alg', `Signaturalgorithmus "${alg || 'unbekannt'}" wird nicht akzeptiert.`);
  }

  const kid = typeof header.kid === 'string' ? header.kid : undefined;
  const candidateKeys = options.jwks.keys.filter((key) => {
    if (key.kty !== algSpec.kty) return false;
    if (key.use && key.use !== 'sig') return false;
    if (key.alg && key.alg !== alg) return false;
    if (kid !== undefined && key.kid !== undefined && key.kid !== kid) return false;
    if (kid !== undefined && key.kid === undefined) return false;
    return true;
  });

  if (candidateKeys.length === 0) {
    throw new OidcError('jwks_key_missing', 'Kein passender Signaturschlüssel im JWKS gefunden.');
  }

  const signingInput = Buffer.from(`${headerPart}.${payloadPart}`, 'ascii');
  const signature = Buffer.from(signaturePart, 'base64url');

  let verified = false;
  for (const jwk of candidateKeys) {
    try {
      const publicKey = createPublicKey({ key: jwk, format: 'jwk' });
      const ok = verifySignature(
        algSpec.hash,
        signingInput,
        {
          key: publicKey,
          ...(algSpec.padding !== undefined ? { padding: algSpec.padding } : {}),
          ...(algSpec.saltLength !== undefined ? { saltLength: algSpec.saltLength } : {}),
          ...(algSpec.dsaEncoding !== undefined ? { dsaEncoding: algSpec.dsaEncoding } : {}),
        },
        signature,
      );
      if (ok) {
        verified = true;
        break;
      }
    } catch {
      // Try next matching key if JWKS holds rotated keys.
    }
  }

  if (!verified) {
    throw new OidcError('invalid_signature', 'Signatur des ID-Tokens ist ungültig.');
  }

  const claims = decodeBase64UrlJson(payloadPart) as IdTokenClaims;

  // 1. Issuer check
  if (typeof claims.iss !== 'string' || normalizeIssuer(claims.iss) !== normalizeIssuer(options.issuer)) {
    throw new OidcError('invalid_issuer', 'Issuer (iss) des ID-Tokens stimmt nicht überein.');
  }

  // 2. Audience check (and azp for multi-audience tokens per OIDC Core 1.0 §3.1.3.7)
  const aud = claims.aud;
  if (typeof aud === 'string') {
    if (aud !== options.audience) {
      throw new OidcError('invalid_audience', 'Audience (aud) des ID-Tokens stimmt nicht überein.');
    }
  } else if (Array.isArray(aud)) {
    const validStrings = aud.every((entry) => typeof entry === 'string');
    if (!validStrings || !aud.includes(options.audience)) {
      throw new OidcError('invalid_audience', 'Audience (aud) des ID-Tokens enthält diese Anwendung nicht.');
    }
    if (aud.length > 1 && claims.azp !== options.audience) {
      throw new OidcError('invalid_audience', 'Authorized Party (azp) bei mehrfacher Audience fehlt oder weicht ab.');
    }
  } else {
    throw new OidcError('invalid_audience', 'Audience (aud) fehlt im ID-Token.');
  }

  // 3. Expiration and Not-Before checks
  const nowSeconds = options.nowSeconds ?? Math.floor(Date.now() / 1000);
  const skew = options.clockSkewSeconds ?? 60;
  if (typeof claims.exp !== 'number' || !Number.isFinite(claims.exp) || nowSeconds - skew >= claims.exp) {
    throw new OidcError('expired_token', 'ID-Token ist abgelaufen.');
  }
  if (claims.nbf !== undefined) {
    if (typeof claims.nbf !== 'number' || !Number.isFinite(claims.nbf) || nowSeconds + skew < claims.nbf) {
      throw new OidcError('token_not_yet_valid', 'ID-Token ist noch nicht gültig.');
    }
  }

  // 4. Nonce check (constant time)
  if (typeof claims.nonce !== 'string' || claims.nonce === '' || !constantTimeEqual(claims.nonce, options.expectedNonce)) {
    throw new OidcError('invalid_nonce', 'Nonce im ID-Token fehlt oder stimmt nicht überein.');
  }

  // 5. Subject check
  if (typeof claims.sub !== 'string' || claims.sub.trim() === '' || claims.sub.length > 255) {
    throw new OidcError('missing_subject', 'Subject (sub) fehlt im ID-Token.');
  }

  return claims;
}
