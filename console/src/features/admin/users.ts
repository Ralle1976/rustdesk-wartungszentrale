import { randomUUID } from 'node:crypto';
import type { Context } from '../auth/context';
import { isValidRole, type AnyRole } from '../auth/keyrule';
import { Refused } from '../auth/route';
import { WORD_MS, hashSecret, newWord } from '../auth/secrets';
import type { SignedIn } from '../auth/sessions';
import { appendLedger } from '../ledger/ledger';
import { actorOf, brief, carrierOf } from '../persons/entry';
import { describeFailure } from '../../lib/failure';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ROLE_ORDER: Readonly<Record<string, number>> = {
  owner: 0,
  admin: 1,
  technician: 2,
  auditor: 3,
  observer: 4,
};

export type AdminSsoLink = {
  id: string;
  provider: string;
  issuer: string;
  email: string | null;
  mappedGroups: string[];
  lastLoginAt: string | null;
  revokedAt: string | null;
};

export type AdminUserRow = {
  id: string;
  name: string;
  role: AnyRole;
  state: 'invited' | 'active' | 'disabled';
  createdAt: string;
  passkeyCount: number;
  recoveryCodesLeft: number | null;
  activeSessionCount: number;
  ssoLinks: AdminSsoLink[];
};

export type UsersDashboardData = {
  users: AdminUserRow[];
  summary: {
    total: number;
    active: number;
    invited: number;
    disabled: number;
    ssoLinked: number;
    auditors: number;
  };
};

function parseGroupsJson(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : [];
  } catch {
    return [];
  }
}

export async function listAdminUsers(
  ctx: Pick<Context, 'prisma'>,
  now: Date = new Date(),
): Promise<UsersDashboardData> {
  const idleCutoff = new Date(now.getTime() - 30 * 60_000);
  const ageCutoff = new Date(now.getTime() - 12 * 3_600_000);

  const [persons, passkeys, codes, sessions, ssoRows] = await Promise.all([
    ctx.prisma.person.findMany({ orderBy: { name: 'asc' } }),
    ctx.prisma.passkey.groupBy({ by: ['person_id'], where: { revoked_at: null }, _count: { _all: true } }),
    ctx.prisma.recovery_code.groupBy({ by: ['person_id'], where: { used_at: null }, _count: { _all: true } }),
    ctx.prisma.console_session.groupBy({
      by: ['person_id'],
      where: { ended_at: null, last_seen_at: { gte: idleCutoff }, created_at: { gte: ageCutoff } },
      _count: { _all: true },
    }),
    ctx.prisma.sso_identity.findMany({ orderBy: { created_at: 'desc' } }),
  ]);

  const countMap = (rows: { person_id: string; _count: { _all: number } }[]) =>
    new Map(rows.map((row) => [row.person_id, row._count._all]));

  const keyCounts = countMap(passkeys);
  const codeCounts = countMap(codes);
  const sessionCounts = countMap(sessions);

  const ssoByPerson = new Map<string, AdminSsoLink[]>();
  for (const row of ssoRows) {
    const list = ssoByPerson.get(row.person_id) ?? [];
    list.push({
      id: row.id,
      provider: row.provider,
      issuer: row.issuer,
      email: row.email,
      mappedGroups: parseGroupsJson(row.mapped_groups),
      lastLoginAt: row.last_login_at ? row.last_login_at.toISOString() : null,
      revokedAt: row.revoked_at ? row.revoked_at.toISOString() : null,
    });
    ssoByPerson.set(row.person_id, list);
  }

  const users: AdminUserRow[] = persons
    .map((p) => ({
      id: p.id,
      name: p.name,
      role: p.role as AnyRole,
      state: p.state as AdminUserRow['state'],
      createdAt: p.created_at.toISOString(),
      passkeyCount: keyCounts.get(p.id) ?? 0,
      recoveryCodesLeft: p.role === 'owner' ? (codeCounts.get(p.id) ?? 0) : null,
      activeSessionCount: sessionCounts.get(p.id) ?? 0,
      ssoLinks: ssoByPerson.get(p.id) ?? [],
    }))
    .sort((a, b) => (ROLE_ORDER[a.role] ?? 9) - (ROLE_ORDER[b.role] ?? 9) || a.name.localeCompare(b.name, 'de'));

  return {
    users,
    summary: {
      total: users.length,
      active: users.filter((u) => u.state === 'active').length,
      invited: users.filter((u) => u.state === 'invited').length,
      disabled: users.filter((u) => u.state === 'disabled').length,
      ssoLinked: users.filter((u) => u.ssoLinks.some((s) => s.revokedAt === null)).length,
      auditors: users.filter((u) => u.role === 'auditor' || u.role === 'observer').length,
    },
  };
}

function cleanUserName(name: string): string {
  const trimmed = name.trim();
  if (trimmed === '' || Array.from(trimmed).length > 100 || /\p{Cc}/u.test(trimmed)) {
    throw new Refused('Der Name muss 1 bis 100 Zeichen enthalten und darf keine Steuerzeichen führen.');
  }
  return trimmed;
}

export async function inviteEnterpriseUser(
  ctx: Pick<Context, 'prisma' | 'pool' | 'anchors'>,
  me: SignedIn,
  args: { name: string; role: string },
  now: Date = new Date(),
): Promise<{ ledgerSeq: string; person: { id: string; name: string; role: AnyRole; state: 'invited' }; word: string; expiresAt: string }> {
  const name = cleanUserName(args.name);
  const role = args.role.trim();
  if (role === 'owner' || !isValidRole(role)) {
    throw new Refused('Erlaubte Rollen für Einladungen: admin, technician, auditor oder observer (nicht owner).');
  }

  const existing = await ctx.prisma.person.findUnique({ where: { name }, select: { id: true } });
  if (existing) {
    throw new Refused(`Ein Benutzer mit dem Namen „${name}“ existiert bereits.`, 409);
  }

  const id = randomUUID();
  const carrier = carrierOf(me);
  const entry = await appendLedger(
    ctx.pool,
    {
      kind: 'ADMIN',
      payload: {
        type: 'person_add',
        person: { id, name, role },
        ...actorOf(carrier),
      },
    },
    ctx.anchors,
  );

  const word = newWord();
  const expiresAt = new Date(now.getTime() + WORD_MS);

  try {
    await ctx.prisma.$transaction([
      ctx.prisma.person.create({ data: { id, name, role, state: 'invited', created_at: now } }),
      ctx.prisma.invitation.create({
        data: { kind: 'invite', person_id: id, word_hash: hashSecret(word), created_at: now, expires_at: expiresAt },
      }),
    ]);
  } catch (error) {
    throw new Refused(`Benutzer konnte nicht gespeichert werden (${describeFailure(error)}).`);
  }

  return {
    ledgerSeq: entry.seq.toString(),
    person: { id, name, role, state: 'invited' },
    word,
    expiresAt: expiresAt.toISOString(),
  };
}

export async function changeUserRole(
  ctx: Pick<Context, 'prisma' | 'pool' | 'anchors'>,
  me: SignedIn,
  args: { personId: string; role: string },
): Promise<{ ledgerSeq: string; personId: string; role: AnyRole }> {
  if (!UUID_RE.test(args.personId)) throw new Refused('Ungültige Benutzer-Kennung.');
  const targetRole = args.role.trim();
  if (targetRole === 'owner' || !isValidRole(targetRole)) {
    throw new Refused('Die Rolle "owner" kann nicht vergeben werden. Erlaubt: admin, technician, auditor, observer.');
  }

  const person = await ctx.prisma.person.findUnique({ where: { id: args.personId } });
  if (!person) throw new Refused('Dieser Benutzer wurde nicht gefunden.', 404);
  if (person.role === 'owner') {
    throw new Refused('Die Rolle des Eigentümers kann nicht geändert werden.', 403);
  }
  if (person.id === me.personId) {
    throw new Refused('Die eigene Rolle kann nicht über diese Aktion geändert werden.', 403);
  }
  if (person.role === targetRole) {
    throw new Refused(`„${person.name}“ hat bereits diese Rolle.`);
  }

  const carrier = carrierOf(me);
  const entry = await appendLedger(
    ctx.pool,
    {
      kind: 'ADMIN',
      payload: {
        type: 'person_role_change',
        person: brief(person),
        previous_role: person.role,
        new_role: targetRole,
        ...actorOf(carrier),
      },
    },
    ctx.anchors,
  );

  await ctx.prisma.person.update({
    where: { id: person.id },
    data: { role: targetRole },
  });

  return { ledgerSeq: entry.seq.toString(), personId: person.id, role: targetRole };
}

export async function changeUserState(
  ctx: Pick<Context, 'prisma' | 'pool' | 'anchors'>,
  me: SignedIn,
  args: { personId: string; state: 'active' | 'disabled' },
  now: Date = new Date(),
): Promise<{ ledgerSeq: string; personId: string; state: 'active' | 'disabled' }> {
  if (!UUID_RE.test(args.personId)) throw new Refused('Ungültige Benutzer-Kennung.');
  if (args.state !== 'active' && args.state !== 'disabled') {
    throw new Refused('Zustand muss "active" oder "disabled" sein.');
  }

  const person = await ctx.prisma.person.findUnique({ where: { id: args.personId } });
  if (!person) throw new Refused('Dieser Benutzer wurde nicht gefunden.', 404);
  if (person.role === 'owner' && args.state === 'disabled') {
    throw new Refused('Der Eigentümer kann nicht gesperrt werden.', 403);
  }
  if (person.id === me.personId && args.state === 'disabled') {
    throw new Refused('Das eigene Konto kann nicht gesperrt werden.', 403);
  }
  if (person.state === args.state) {
    throw new Refused(`„${person.name}“ ist bereits ${args.state === 'active' ? 'aktiv' : 'gesperrt'}.`);
  }

  if (args.state === 'active') {
    const [keyCount, ssoCount, wordCount] = await Promise.all([
      ctx.prisma.passkey.count({ where: { person_id: person.id, revoked_at: null } }),
      ctx.prisma.sso_identity.count({ where: { person_id: person.id, revoked_at: null } }),
      // A word that is still open on a locked person was issued after the lock, on purpose: the lock lets the open
      // words expire. It is the way back that the refusal of a person without key and link names.
      ctx.prisma.invitation.count({ where: { person_id: person.id, used_at: null, expires_at: { gt: now } } }),
    ]);
    if (keyCount === 0 && ssoCount === 0 && !(person.state === 'disabled' && wordCount > 0)) {
      throw new Refused(
        `„${person.name}“ besitzt weder einen aktiven Passkey noch eine aktive SSO-Verknüpfung und hat kein offenes Einrichtungswort. Mit „Passkey zurücksetzen“ ein neues Wort ausgeben und dann freischalten.`,
      );
    }
  }

  const carrier = carrierOf(me);
  const entry = await appendLedger(
    ctx.pool,
    {
      kind: 'ADMIN',
      payload: {
        type: args.state === 'active' ? 'person_enable' : 'person_disable',
        person: brief(person),
        ...actorOf(carrier),
      },
    },
    ctx.anchors,
  );

  if (args.state === 'disabled') {
    await ctx.prisma.$transaction([
      ctx.prisma.person.update({ where: { id: person.id }, data: { state: 'disabled' } }),
      ctx.prisma.invitation.updateMany({ where: { person_id: person.id, used_at: null }, data: { expires_at: now } }),
      ctx.prisma.console_session.updateMany({ where: { person_id: person.id, ended_at: null }, data: { ended_at: now } }),
    ]);
  } else {
    await ctx.prisma.person.update({ where: { id: person.id }, data: { state: 'active' } });
  }

  return { ledgerSeq: entry.seq.toString(), personId: person.id, state: args.state };
}

export async function resetUserPasskeys(
  ctx: Pick<Context, 'prisma' | 'pool' | 'anchors'>,
  me: SignedIn,
  args: { personId: string },
  now: Date = new Date(),
): Promise<{ ledgerSeq: string; personId: string; word: string; expiresAt: string; revoked: number }> {
  if (!UUID_RE.test(args.personId)) throw new Refused('Ungültige Benutzer-Kennung.');
  const person = await ctx.prisma.person.findUnique({ where: { id: args.personId } });
  if (!person) throw new Refused('Dieser Benutzer wurde nicht gefunden.', 404);
  if (person.role === 'owner') {
    throw new Refused('Passkeys des Eigentümers werden ausschließlich über Wiederherstellungscodes ersetzt.', 403);
  }

  const word = newWord();
  const expiresAt = new Date(now.getTime() + WORD_MS);
  const revoked = await ctx.prisma.passkey.count({ where: { person_id: person.id, revoked_at: null } });
  const carrier = carrierOf(me);

  const entry = await appendLedger(
    ctx.pool,
    {
      kind: 'ADMIN',
      payload: {
        type: 'passkey_reset',
        person: brief(person),
        revoked,
        ...actorOf(carrier),
      },
    },
    ctx.anchors,
  );

  await ctx.prisma.$transaction([
    ctx.prisma.passkey.updateMany({ where: { person_id: person.id, revoked_at: null }, data: { revoked_at: now } }),
    ctx.prisma.invitation.create({
      data: { kind: 'invite', person_id: person.id, word_hash: hashSecret(word), created_at: now, expires_at: expiresAt },
    }),
    ctx.prisma.console_session.updateMany({ where: { person_id: person.id, ended_at: null }, data: { ended_at: now } }),
  ]);

  return { ledgerSeq: entry.seq.toString(), personId: person.id, word, expiresAt: expiresAt.toISOString(), revoked };
}
