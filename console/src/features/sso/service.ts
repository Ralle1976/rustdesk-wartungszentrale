import { randomUUID } from 'node:crypto';
import type { Context } from '../auth/context';
import {
  SSO_FLOW_COOKIE,
  clearSsoFlowCookie,
  cookieValue,
  openSession,
  sessionCookie,
  ssoFlowCookie,
} from '../auth/sessions';
import { clientAddress } from '../devices/request';
import { appendLedger } from '../ledger/ledger';
import { readSsoConfig, type SsoConfig } from './config';
import { resolveRoleFromClaims } from './groupMapping';
import {
  OidcError,
  buildAuthorizationUrl,
  constantTimeEqual,
  discoverOidc,
  exchangeCodeForTokens,
  fetchJwks,
  generateNonce,
  generatePkce,
  generateState,
  verifyIdToken,
  type FetchLike,
  type IdTokenClaims,
} from './oidc';
import { sharedSsoStore, type SsoStateStore } from './store';

export type SsoErrorKey =
  | 'disabled'
  | 'flow_expired'
  | 'state_mismatch'
  | 'nonce_replay'
  | 'token_invalid'
  | 'no_group'
  | 'account_disabled'
  | 'provider_error';

export const SSO_ERROR_MESSAGES: Readonly<Record<SsoErrorKey, string>> = {
  disabled: 'Domänen-SSO ist auf diesem Server nicht aktiviert.',
  flow_expired: 'Der SSO-Anmeldeablauf ist abgelaufen. Bitte erneut anmelden.',
  state_mismatch: 'Die SSO-Anmeldung konnte nicht verifiziert werden (ungültiger Status).',
  nonce_replay: 'Dieses SSO-Token wurde bereits verwendet. Bitte erneut anmelden.',
  token_invalid: 'Die Identitätsprüfung des Domänen-Servers ist fehlgeschlagen.',
  no_group: 'Ihr Domänenkonto ist keiner freigegebenen Wartungszentrale-Gruppe zugeordnet.',
  account_disabled: 'Ihr Zugang ist gesperrt oder die SSO-Verknüpfung wurde widerrufen.',
  provider_error: 'Der Domänen-Anmeldedienst hat die Anmeldung abgelehnt oder nicht geantwortet.',
};

export type SsoServiceDeps = {
  config?: SsoConfig | null;
  store?: SsoStateStore;
  fetcher?: FetchLike;
  now?: () => Date;
};

function redirectWithError(origin: string, code: SsoErrorKey, clearCookie = true): Response {
  const target = new URL('/anmeldung', origin);
  target.searchParams.set('sso_error', code);
  const headers = new Headers({ location: target.toString() });
  if (clearCookie) headers.append('set-cookie', clearSsoFlowCookie());
  return new Response(null, { status: 302, headers });
}

function sanitizeDisplayName(claims: IdTokenClaims): string {
  const candidates = [claims.name, claims.preferred_username, claims.email, claims.sub];
  for (const candidate of candidates) {
    if (typeof candidate !== 'string') continue;
    const clean = candidate.replace(/\p{Cc}/gu, '').trim().slice(0, 88);
    if (clean !== '') return clean;
  }
  return `SSO-${claims.sub.slice(0, 16)}`;
}

async function allocateUniquePersonName(ctx: Context, baseName: string): Promise<string> {
  const existing = await ctx.prisma.person.findUnique({ where: { name: baseName }, select: { id: true } });
  if (!existing) return baseName;
  for (let i = 2; i <= 20; i += 1) {
    const candidate = `${baseName.slice(0, 92)} (${i})`;
    const taken = await ctx.prisma.person.findUnique({ where: { name: candidate }, select: { id: true } });
    if (!taken) return candidate;
  }
  return `${baseName.slice(0, 80)}-${randomUUID().slice(0, 8)}`;
}

// Same-origin landing document: initiates a fresh same-site navigation so the SameSite=Strict session cookie
// travels reliably to /geraete even when the browser arrived from a cross-site IdP redirect, with zero inline scripts or styles.
function ssoCompletionHtml(): string {
  return [
    '<!DOCTYPE html>',
    '<html lang="de">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta http-equiv="refresh" content="0;url=/geraete">',
    '<title>Anmeldung abgeschlossen – Wartungszentrale</title>',
    '</head>',
    '<body>',
    '<p>Domänen-Anmeldung erfolgreich. <a href="/geraete">Weiter zu den Geräten</a></p>',
    '</body>',
    '</html>',
  ].join('');
}

export async function beginSsoLogin(
  request: Request,
  ctx: Context,
  deps: SsoServiceDeps = {},
): Promise<Response> {
  await ctx.limits.admitLogin(clientAddress(request));
  const config = deps.config !== undefined ? deps.config : readSsoConfig();
  if (!config) {
    return redirectWithError(ctx.console.origin, 'disabled', false);
  }

  const store = deps.store ?? sharedSsoStore();
  const fetcher = deps.fetcher ?? fetch;
  const nowMs = (deps.now?.() ?? new Date()).getTime();

  let discovery;
  try {
    discovery = await discoverOidc(config.issuerUrl, fetcher, nowMs);
  } catch {
    return redirectWithError(ctx.console.origin, 'provider_error', false);
  }

  const pkce = generatePkce();
  const state = generateState();
  const nonce = generateNonce();
  const flowId = store.put({ state, nonce, codeVerifier: pkce.codeVerifier });
  const authUrl = buildAuthorizationUrl(config, discovery, {
    state,
    nonce,
    codeChallenge: pkce.codeChallenge,
  });

  return new Response(null, {
    status: 302,
    headers: {
      location: authUrl,
      'set-cookie': ssoFlowCookie(flowId),
      'cache-control': 'no-store',
    },
  });
}

export async function finishSsoCallback(
  request: Request,
  ctx: Context,
  deps: SsoServiceDeps = {},
): Promise<Response> {
  await ctx.limits.admitLogin(clientAddress(request));
  const config = deps.config !== undefined ? deps.config : readSsoConfig();
  if (!config) {
    return redirectWithError(ctx.console.origin, 'disabled');
  }

  const store = deps.store ?? sharedSsoStore();
  const fetcher = deps.fetcher ?? fetch;
  const now = deps.now?.() ?? new Date();
  const url = new URL(request.url);

  if (url.searchParams.get('error')) {
    return redirectWithError(ctx.console.origin, 'provider_error');
  }

  const code = url.searchParams.get('code')?.trim() ?? '';
  const returnedState = url.searchParams.get('state')?.trim() ?? '';
  const flowId = cookieValue(request.headers.get('cookie'), SSO_FLOW_COOKIE);

  if (!flowId || !/^[0-9a-f]{32}$/.test(flowId)) {
    return redirectWithError(ctx.console.origin, 'flow_expired');
  }

  const tx = store.take(flowId);
  if (!tx) {
    return redirectWithError(ctx.console.origin, 'flow_expired');
  }

  if (code === '' || returnedState === '' || !constantTimeEqual(returnedState, tx.state)) {
    return redirectWithError(ctx.console.origin, 'state_mismatch');
  }

  let claims: IdTokenClaims;
  let issuer: string;
  try {
    const discovery = await discoverOidc(config.issuerUrl, fetcher, now.getTime());
    issuer = discovery.issuer;
    const tokens = await exchangeCodeForTokens(
      config,
      discovery,
      { code, codeVerifier: tx.codeVerifier },
      fetcher,
    );
    const jwks = await fetchJwks(discovery.jwks_uri, fetcher);
    claims = verifyIdToken(tokens.idToken, {
      issuer: discovery.issuer,
      audience: config.clientId,
      expectedNonce: tx.nonce,
      jwks,
      nowSeconds: Math.floor(now.getTime() / 1000),
    });
  } catch (error) {
    if (error instanceof OidcError && (error.code === 'discovery_failed' || error.code === 'token_exchange_failed' || error.code === 'jwks_failed')) {
      return redirectWithError(ctx.console.origin, 'provider_error');
    }
    return redirectWithError(ctx.console.origin, 'token_invalid');
  }

  if (!store.consumeNonce(tx.nonce)) {
    return redirectWithError(ctx.console.origin, 'nonce_replay');
  }

  // Fail-closed domain group -> role mapping (never grants 'owner').
  const resolution = resolveRoleFromClaims(claims, config.groupRoleMap, config.groupsClaims);
  if (!resolution) {
    await appendLedger(
      ctx.pool,
      {
        kind: 'ADMIN',
        payload: {
          type: 'sso_login_denied',
          reason: 'no_matching_group',
          provider: config.providerName,
          issuer,
          subject: claims.sub,
          by: null,
          by_id: null,
          by_role: null,
          os_user: null,
          verified_at: null,
        },
      },
      ctx.anchors,
    );
    return redirectWithError(ctx.console.origin, 'no_group');
  }

  const email = typeof claims.email === 'string' ? claims.email.trim().slice(0, 320) || null : null;
  const groupsJson = JSON.stringify(resolution.matchedGroups);

  const existingLink = await ctx.prisma.sso_identity.findUnique({
    where: { issuer_external_subject: { issuer, external_subject: claims.sub } },
    include: { person: true },
  });

  let personId: string;
  let personName: string;
  let effectiveRole: string;

  if (existingLink) {
    if (existingLink.revoked_at !== null || existingLink.person.state === 'disabled') {
      await appendLedger(
        ctx.pool,
        {
          kind: 'ADMIN',
          payload: {
            type: 'sso_login_denied',
            reason: existingLink.revoked_at !== null ? 'sso_revoked' : 'person_disabled',
            provider: config.providerName,
            issuer,
            subject: claims.sub,
            person: { id: existingLink.person.id, name: existingLink.person.name, role: existingLink.person.role },
            by: null,
            by_id: null,
            by_role: null,
            os_user: null,
            verified_at: null,
          },
        },
        ctx.anchors,
      );
      return redirectWithError(ctx.console.origin, 'account_disabled');
    }

    // Never overwrite or escalate an owner role via SSO.
    effectiveRole = existingLink.person.role === 'owner' ? 'owner' : resolution.role;
    personId = existingLink.person.id;
    personName = existingLink.person.name;

    await ctx.prisma.$transaction([
      ctx.prisma.sso_identity.update({
        where: { id: existingLink.id },
        data: {
          email,
          mapped_groups: groupsJson,
          last_login_at: now,
          provider: config.providerName,
        },
      }),
      ...(existingLink.person.role !== effectiveRole || existingLink.person.state !== 'active'
        ? [
            ctx.prisma.person.update({
              where: { id: existingLink.person.id },
              data: { role: effectiveRole, state: 'active' },
            }),
          ]
        : []),
    ]);
  } else {
    personId = randomUUID();
    personName = await allocateUniquePersonName(ctx, sanitizeDisplayName(claims));
    effectiveRole = resolution.role;

    await appendLedger(
      ctx.pool,
      {
        kind: 'ADMIN',
        payload: {
          type: 'sso_person_provisioned',
          provider: config.providerName,
          issuer,
          subject: claims.sub,
          person: { id: personId, name: personName, role: effectiveRole },
          matched_groups: resolution.matchedGroups,
          by: null,
          by_id: null,
          by_role: null,
          os_user: null,
          verified_at: null,
        },
      },
      ctx.anchors,
    );

    await ctx.prisma.$transaction([
      ctx.prisma.person.create({
        data: {
          id: personId,
          name: personName,
          role: effectiveRole,
          state: 'active',
          created_at: now,
        },
      }),
      ctx.prisma.sso_identity.create({
        data: {
          person_id: personId,
          provider: config.providerName,
          issuer,
          external_subject: claims.sub,
          email,
          mapped_groups: groupsJson,
          created_at: now,
          last_login_at: now,
        },
      }),
    ]);
  }

  await appendLedger(
    ctx.pool,
    {
      kind: 'ADMIN',
      payload: {
        type: 'sso_login',
        provider: config.providerName,
        issuer,
        person: { id: personId, name: personName, role: effectiveRole },
        matched_groups: resolution.matchedGroups,
        step_up_passkey: config.stepUpPasskey,
        by: personName,
        by_id: personId,
        by_role: effectiveRole,
        os_user: null,
        verified_at: config.stepUpPasskey ? null : now.toISOString(),
      },
    },
    ctx.anchors,
  );

  const session = await openSession(
    ctx,
    personId,
    request.headers.get('user-agent'),
    now,
    !config.stepUpPasskey,
  );

  const headers = new Headers({
    'content-type': 'text/html; charset=utf-8',
    'cache-control': 'no-store',
  });
  headers.append('set-cookie', clearSsoFlowCookie());
  headers.append('set-cookie', sessionCookie(session.token));

  return new Response(ssoCompletionHtml(), { status: 200, headers });
}
