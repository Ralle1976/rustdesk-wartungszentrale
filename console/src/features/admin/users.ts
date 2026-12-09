import type { Context } from '../auth/context';
import type { AnyRole } from '../auth/keyrule';
import { parseGroupsJson, type AdminSsoLink } from './ssoLinks';

const ROLE_ORDER: Readonly<Record<string, number>> = {
  owner: 0,
  admin: 1,
  technician: 2,
  auditor: 3,
  observer: 4,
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
  // The setup words that are still open: one of them is a way back into a locked account.
  openWordCount: number;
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

export async function listAdminUsers(
  ctx: Pick<Context, 'prisma'>,
  now: Date = new Date(),
): Promise<UsersDashboardData> {
  const idleCutoff = new Date(now.getTime() - 30 * 60_000);
  const ageCutoff = new Date(now.getTime() - 12 * 3_600_000);

  const [persons, passkeys, codes, sessions, words, ssoRows] = await Promise.all([
    ctx.prisma.person.findMany({ orderBy: { name: 'asc' } }),
    ctx.prisma.passkey.groupBy({ by: ['person_id'], where: { revoked_at: null }, _count: { _all: true } }),
    ctx.prisma.recovery_code.groupBy({ by: ['person_id'], where: { used_at: null }, _count: { _all: true } }),
    ctx.prisma.console_session.groupBy({
      by: ['person_id'],
      where: { ended_at: null, last_seen_at: { gte: idleCutoff }, created_at: { gte: ageCutoff } },
      _count: { _all: true },
    }),
    ctx.prisma.invitation.groupBy({ by: ['person_id'], where: { used_at: null, expires_at: { gt: now } }, _count: { _all: true } }),
    ctx.prisma.sso_identity.findMany({ orderBy: { created_at: 'desc' } }),
  ]);

  const countMap = (rows: { person_id: string; _count: { _all: number } }[]) =>
    new Map(rows.map((row) => [row.person_id, row._count._all]));

  const keyCounts = countMap(passkeys);
  const codeCounts = countMap(codes);
  const sessionCounts = countMap(sessions);
  const wordCounts = countMap(words);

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
  // Active links first, the withdrawn ones after them: a row shows what still counts without scrolling. The order
  // within the two groups stays the order of the query (newest first).
  for (const list of ssoByPerson.values()) {
    list.sort((a, b) => Number(a.revokedAt !== null) - Number(b.revokedAt !== null));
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
      openWordCount: wordCounts.get(p.id) ?? 0,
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
