import { createHash, randomBytes } from 'node:crypto';
import type { Context } from './context';

export const COOKIE = '__Host-wartung';
export const FLOW_COOKIE = '__Host-wartung-ablauf';
export const SSO_FLOW_COOKIE = '__Host-wartung-sso';
// 30 minutes of inactivity and twelve hours at the most, both enforced here on the server (design, section 9).
export const IDLE_MS = 30 * 60_000;
export const MAX_MS = 12 * 3_600_000;
// A critical action needs a WebAuthn assertion that is at most five minutes old.
export const FRESH_MS = 5 * 60_000;
// As long as the challenge of the flow lasts (challenges.ts).
export const FLOW_SECONDS = 300;

export type SignedIn = { personId: string; name: string; role: string; sessionId: string; verifiedAt: Date | null };

const TOKEN = /^[0-9a-f]{64}$/;
const tokenHash = (token: string): string => createHash('sha256').update(token, 'utf8').digest('hex');

// Every function of this file needs the models alone.
type Store = Pick<Context, 'prisma'>;
// The session writer: the client of the process, or the transaction of a person lock (persons/lock.ts).
type SessionWriter = { prisma: Pick<Context['prisma'], 'console_session'> };

// The value of a cookie as it arrives in the header of a request.
export function cookieValue(header: string | null, name: string): string | null {
  const prefix = `${name}=`;
  const pair = header?.split(';').map((part) => part.trim()).find((part) => part.startsWith(prefix));
  return pair === undefined ? null : pair.slice(prefix.length);
}

// __Host- asks for Secure, no Domain and the path /. HttpOnly: no script reads it. Strict: it travels on no request of another site.
export function cookieHeader(name: string, value: string, maxAgeSeconds: number): string {
  return `${name}=${value}; Path=/; Max-Age=${maxAgeSeconds}; Secure; HttpOnly; SameSite=Strict`;
}
export const sessionCookie = (token: string): string => cookieHeader(COOKIE, token, MAX_MS / 1000);
export const flowCookie = (id: string): string => cookieHeader(FLOW_COOKIE, id, FLOW_SECONDS);
// SameSite=Lax is required so the browser carries the short-lived SSO transaction cookie on the IdP GET redirect back.
export const ssoFlowCookie = (id: string): string => `${SSO_FLOW_COOKIE}=${id}; Path=/; Max-Age=${FLOW_SECONDS}; Secure; HttpOnly; SameSite=Lax`;
export const clearSsoFlowCookie = (): string => `${SSO_FLOW_COOKIE}=; Path=/; Max-Age=0; Secure; HttpOnly; SameSite=Lax`;

type Times = { created_at: Date; last_seen_at: Date; ended_at: Date | null };

// A session lives while it is not ended, was seen within the idle time, and is younger than twelve hours.
export function sessionIsLive(row: Times, now: Date = new Date()): boolean {
  return row.ended_at === null && now.getTime() - row.last_seen_at.getTime() <= IDLE_MS && now.getTime() - row.created_at.getTime() <= MAX_MS;
}

// Opens a session and gives the token for the cookie. Only its hash is stored. verified_at is now for Passkey sign-ins
// (a WebAuthn assertion counts as confirmation for five minutes) or null when SSO step-up confirmation is enforced.
export async function openSession(
  db: SessionWriter,
  personId: string,
  userAgent: string | null,
  now = new Date(),
  verified = true,
): Promise<{ token: string; sessionId: string }> {
  const token = randomBytes(32).toString('hex');
  const session = await db.prisma.console_session.create({
    data: {
      person_id: personId, token_hash: tokenHash(token), user_agent: userAgent?.slice(0, 120) ?? null,
      created_at: now, last_seen_at: now, verified_at: verified ? now : null,
    },
    select: { id: true },
  });
  return { token, sessionId: session.id };
}

// The signed-in person of a token, or null: no token, unknown, ended, idle for too long, older than twelve hours, or
// switched off. A valid session moves its time of inactivity with every request.
export async function signedIn(db: Store, token: string | null | undefined, now = new Date()): Promise<SignedIn | null> {
  if (!token || !TOKEN.test(token)) return null;
  const row = await db.prisma.console_session.findUnique({ where: { token_hash: tokenHash(token) }, include: { person: true } });
  if (!row || !sessionIsLive(row, now) || row.person.state !== 'active') return null;
  await db.prisma.console_session.update({ where: { id: row.id }, data: { last_seen_at: now } });
  return { personId: row.person_id, name: row.person.name, role: row.person.role, sessionId: row.id, verifiedAt: row.verified_at };
}

export function isFresh(verifiedAt: Date | null, now: Date = new Date()): boolean {
  return verifiedAt !== null && now.getTime() - verifiedAt.getTime() <= FRESH_MS;
}

// What a session of the page shows. The id is the id of the row, never the token.
export type SessionRow = {
  id: string;
  created_at: Date;
  last_seen_at: Date;
  verified_at: Date | null;
  user_agent: string | null;
};

// The sessions of a person that are still valid, the newest first.
export async function listSessions(db: Store, personId: string, now = new Date()): Promise<SessionRow[]> {
  const rows = await db.prisma.console_session.findMany({
    where: { person_id: personId, ended_at: null },
    orderBy: { created_at: 'desc' },
    select: { id: true, created_at: true, last_seen_at: true, verified_at: true, user_agent: true },
  });
  return rows.filter((row) => sessionIsLive({ ...row, ended_at: null }, now));
}

export async function endSession(db: Store, sessionId: string, now = new Date()): Promise<void> {
  await db.prisma.console_session.updateMany({ where: { id: sessionId, ended_at: null }, data: { ended_at: now } });
}

// Sign out everywhere: every open session of the person ends, this one included.
export async function endEverySession(db: Store, personId: string, now = new Date()): Promise<void> {
  await db.prisma.console_session.updateMany({ where: { person_id: personId, ended_at: null }, data: { ended_at: now } });
}
