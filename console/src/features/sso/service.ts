import { randomUUID } from 'node:crypto';
import type { Context } from '../auth/context';
import { SSO_FLOW_COOKIE, cookieValue, openSession, ssoFlowCookie } from '../auth/sessions';
import { clientAddress } from '../devices/request';
import { appendLedger } from '../ledger/ledger';
import { lockPerson } from '../persons/lock';
import { completionResponse, signInExistingLink } from './complete';
import { readSsoConfig, type SsoConfig } from './config';
import { recordSsoDenial } from './denial';
import { redirectWithError } from './errors';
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

export type SsoServiceDeps = {
  config?: SsoConfig | null;
  store?: SsoStateStore;
  fetcher?: FetchLike;
  now?: () => Date;
};

function sanitizeDisplayName(claims: IdTokenClaims): string {
  const candidates = [claims.name, claims.preferred_username, claims.email, claims.sub];
  for (const candidate of candidates) {
    if (typeof candidate !== 'string') continue;
    const clean = candidate.replace(/\p{Cc}/gu, '').trim().slice(0, 88);
    if (clean !== '') return clean;
  }
  return `SSO-${claims.sub.slice(0, 16)}`;
}

type PersonLookup = { person: Pick<Context['prisma']['person'], 'findUnique'> };

async function allocateUniquePersonName(db: PersonLookup, baseName: string): Promise<string> {
  const existing = await db.person.findUnique({ where: { name: baseName }, select: { id: true } });
  if (!existing) return baseName;
  for (let i = 2; i <= 20; i += 1) {
    const candidate = `${baseName.slice(0, 92)} (${i})`;
    const taken = await db.person.findUnique({ where: { name: candidate }, select: { id: true } });
    if (!taken) return candidate;
  }
  return `${baseName.slice(0, 80)}-${randomUUID().slice(0, 8)}`;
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
    await recordSsoDenial(ctx, {
      reason: 'no_matching_group',
      provider: config.providerName,
      issuer,
      subject: claims.sub,
    });
    return redirectWithError(ctx.console.origin, 'no_group');
  }

  const email = typeof claims.email === 'string' ? claims.email.trim().slice(0, 320) || null : null;
  const groupsJson = JSON.stringify(resolution.matchedGroups);
  const userAgent = request.headers.get('user-agent');

  const existingLink = await ctx.prisma.sso_identity.findUnique({
    where: { issuer_external_subject: { issuer, external_subject: claims.sub } },
    include: { person: true },
  });

  if (existingLink) {
    return signInExistingLink(ctx, {
      personId: existingLink.person.id,
      linkId: existingLink.id,
      issuer,
      subject: claims.sub,
      provider: config.providerName,
      email,
      groupsJson,
      matchedGroups: resolution.matchedGroups,
      mappedRole: resolution.role,
      stepUpPasskey: config.stepUpPasskey,
      userAgent,
      now,
    });
  }

  // A new subject becomes a new person. The transaction takes the person lock before the row exists, under the id it
  // gets: a withdrawal of this person can only come after the account is visible, and then it waits for this login
  // and ends the session it opens.
  const personId = randomUUID();
  return ctx.prisma.$transaction(
    async (tx) => {
      await lockPerson(tx, personId);
      const personName = await allocateUniquePersonName(tx, sanitizeDisplayName(claims));

    await appendLedger(
      ctx.pool,
      {
        kind: 'ADMIN',
        payload: {
          type: 'sso_person_provisioned',
          provider: config.providerName,
          issuer,
          subject: claims.sub,
          person: { id: personId, name: personName, role: resolution.role },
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

    await tx.person.create({
      data: {
        id: personId,
        name: personName,
        role: resolution.role,
        state: 'active',
        created_at: now,
      },
    });
    await tx.sso_identity.create({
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
    });

    await appendLedger(
      ctx.pool,
      {
        kind: 'ADMIN',
        payload: {
          type: 'sso_login',
          provider: config.providerName,
          issuer,
          person: { id: personId, name: personName, role: resolution.role },
          matched_groups: resolution.matchedGroups,
          step_up_passkey: config.stepUpPasskey,
          by: personName,
          by_id: personId,
          by_role: resolution.role,
          os_user: null,
          verified_at: config.stepUpPasskey ? null : now.toISOString(),
        },
      },
      ctx.anchors,
    );

      const session = await openSession({ prisma: tx }, personId, userAgent, now, !config.stepUpPasskey);
      return completionResponse(session.token);
    },
    // Waiting for the person lock (at most 5 s, lock_timeout) and the ledger append need more than the default.
    { timeout: 10_000 },
  );
}
