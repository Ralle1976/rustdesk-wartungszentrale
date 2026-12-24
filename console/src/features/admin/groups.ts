import { randomUUID } from 'node:crypto';
import type { Context } from '../auth/context';
import { Refused } from '../auth/route';
import type { SignedIn } from '../auth/sessions';
import { appendLedger } from '../ledger/ledger';
import { actorOf, carrierOf } from '../persons/entry';

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type DeviceGroupRow = {
  id: string;
  tenantId: string;
  parentId: string | null;
  name: string;
  sortOrder: number;
  createdAt: string;
  deviceCount: number;
};

export type GroupTreeNode = DeviceGroupRow & { children: GroupTreeNode[] };

// Die MAX-Länge eines Gruppen-Namens steht in der Migration (VARCHAR 120) und im Prisma-Schema.
const NAME_MAX = 120;

export async function listDeviceGroups(
  ctx: Pick<Context, 'prisma'>,
  tenantId?: string,
): Promise<DeviceGroupRow[]> {
  const where: { tenantId?: string } = {};
  if (tenantId) where.tenantId = tenantId;

  const [groups, counts] = await Promise.all([
    ctx.prisma.deviceGroup.findMany({
      where,
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
    }),
    ctx.prisma.device.groupBy({
      by: ['group_id'],
      where: { group_id: { not: null } },
      _count: { group_id: true },
    }),
  ]);

  const countByGroup = new Map(counts.map((c) => [c.group_id!, c._count.group_id]));

  return groups.map((g) => ({
    id: g.id,
    tenantId: g.tenantId,
    parentId: g.parentId,
    name: g.name,
    sortOrder: g.sortOrder,
    createdAt: g.createdAt.toISOString(),
    deviceCount: countByGroup.get(g.id) ?? 0,
  }));
}

// Baut aus der flachen Liste einen Baum (Rekursion über parent_id). Wurzeln zuerst, sortiert.
export function buildGroupTree(flat: DeviceGroupRow[]): GroupTreeNode[] {
  byId = new Map(flat.map((g) => [g.id, { ...g, children: [] }]));
  const roots: GroupTreeNode[] = [];
  for (const node of byId.values()) {
    if (node.parentId === null || !byId.has(node.parentId)) {
      roots.push(node);
    } else {
      byId.get(node.parentId)!.children.push(node);
    }
  }
  roots.sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, 'de'));
  for (const node of byId.values()) {
    node.children.sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, 'de'));
  }
  return roots;
}

let byId: Map<string, GroupTreeNode> = new Map();

export async function createDeviceGroup(
  ctx: Pick<Context, 'prisma' | 'pool' | 'anchors'>,
  me: SignedIn,
  args: { tenantId: string; name: string; parentId?: string | null },
): Promise<{ ledgerSeq: string; group: DeviceGroupRow }> {
  if (!UUID_RE.test(args.tenantId)) {
    throw new Refused('Ungültige Mandanten-Kennung.');
  }
  const name = args.name.trim();
  if (name === '' || Array.from(name).length > NAME_MAX || /\p{Cc}/u.test(name)) {
    throw new Refused('Der Gruppenname muss 1 bis 120 Zeichen enthalten und darf keine Steuerzeichen führen.');
  }
  if (args.parentId !== undefined && args.parentId !== null && !UUID_RE.test(args.parentId)) {
    throw new Refused('Ungültige Eltern-Gruppe.');
  }

  const [tenant, parent] = await Promise.all([
    ctx.prisma.tenant.findUnique({ where: { id: args.tenantId } }),
    args.parentId ? ctx.prisma.deviceGroup.findUnique({ where: { id: args.parentId } }) : null,
  ]);

  if (!tenant) throw new Refused('Dieser Mandant wurde nicht gefunden.', 404);
  if (args.parentId && !parent) throw new Refused('Diese Eltern-Gruppe wurde nicht gefunden.', 404);
  if (parent && parent.tenantId !== args.tenantId) {
    throw new Refused('Die Eltern-Gruppe gehört zu einem anderen Mandanten.');
  }

  // Ein Name ist innerhalb eines Mandanten einmalig (UNIQUE der Migration). Ein Doppelanlegen wird abgelehnt.
  const existing = await ctx.prisma.deviceGroup.findFirst({
    where: { tenantId: args.tenantId, name },
  });
  if (existing) {
    throw new Refused(`Eine Gruppe mit dem Namen "${name}" existiert bereits für diesen Mandanten.`);
  }

  const groupId = randomUUID();
  const carrier = carrierOf(me);
  const entry = await appendLedger(
    ctx.pool,
    {
      kind: 'ADMIN',
      payload: {
        type: 'group_add',
        group: { id: groupId, tenantId: args.tenantId, parentId: args.parentId ?? null, name },
        ...actorOf(carrier),
      },
    },
    ctx.anchors,
  );

  try {
    await ctx.prisma.deviceGroup.create({
      data: {
        id: groupId,
        tenantId: args.tenantId,
        parentId: args.parentId ?? null,
        name,
        sortOrder: 0,
        createdAt: new Date(),
      },
    });
  } catch {
    throw new Refused(`Die Gruppe konnte nicht gespeichert werden.`);
  }

  return {
    ledgerSeq: entry.seq.toString(),
    group: { id: groupId, tenantId: args.tenantId, parentId: args.parentId ?? null, name, sortOrder: 0, createdAt: new Date().toISOString(), deviceCount: 0 },
  };
}

export async function renameDeviceGroup(
  ctx: Pick<Context, 'prisma' | 'pool' | 'anchors'>,
  me: SignedIn,
  args: { groupId: string; name: string },
): Promise<{ ledgerSeq: string; groupId: string; name: string }> {
  if (!UUID_RE.test(args.groupId)) {
    throw new Refused('Ungültige Gruppen-Kennung.');
  }
  const name = args.name.trim();
  if (name === '' || Array.from(name).length > NAME_MAX || /\p{Cc}/u.test(name)) {
    throw new Refused('Der Gruppenname muss 1 bis 120 Zeichen enthalten und darf keine Steuerzeichen führen.');
  }

  const group = await ctx.prisma.deviceGroup.findUnique({ where: { id: args.groupId } });
  if (!group) throw new Refused('Diese Gruppe wurde nicht gefunden.', 404);

  // Ein anderer Name, der bereits bei diesem Mandanten vergeben ist, kollidiert.
  if (name !== group.name) {
    const existing = await ctx.prisma.deviceGroup.findFirst({
      where: { tenantId: group.tenantId, name },
    });
    if (existing) {
      throw new Refused(`Eine Gruppe mit dem Namen "${name}" existiert bereits für diesen Mandanten.`);
    }
  }

  const carrier = carrierOf(me);
  const entry = await appendLedger(
    ctx.pool,
    {
      kind: 'ADMIN',
      payload: {
        type: 'group_rename',
        group: { id: group.id, tenantId: group.tenantId, parentId: group.parentId, name: group.name },
        newName: name,
        ...actorOf(carrier),
      },
    },
    ctx.anchors,
  );

  const changed = await ctx.prisma.deviceGroup.updateMany({
    where: { id: group.id, name: group.name },
    data: { name },
  });
  if (changed.count !== 1) {
    throw new Refused(`Die Gruppe wurde inzwischen verändert. Bitte die Liste neu laden.`);
  }

  return { ledgerSeq: entry.seq.toString(), groupId: group.id, name };
}

export async function deleteDeviceGroup(
  ctx: Pick<Context, 'prisma' | 'pool' | 'anchors'>,
  me: SignedIn,
  args: { groupId: string },
): Promise<{ ledgerSeq: string; groupId: string }> {
  if (!UUID_RE.test(args.groupId)) {
    throw new Refused('Ungültige Gruppen-Kennung.');
  }

  const group = await ctx.prisma.deviceGroup.findUnique({ where: { id: args.groupId } });
  if (!group) throw new Refused('Diese Gruppe wurde nicht gefunden.', 404);

  // Eine Gruppe mit Untergruppen oder Geräten darf nicht gelöscht werden: die Zuordnung muss zuerst aufgelöst werden.
  const [children, devices] = await Promise.all([
    ctx.prisma.deviceGroup.count({ where: { parentId: group.id } }),
    ctx.prisma.device.count({ where: { group_id: group.id } }),
  ]);
  if (children > 0) {
    throw new Refused(`Die Gruppe "${group.name}" enthält Untergruppen. Löschen Sie diese zuerst oder verschieben Sie sie.`);
  }
  if (devices > 0) {
    throw new Refused(`Die Gruppe "${group.name}" enthält ${devices} Gerät${devices === 1 ? '' : 'e'}. Hängen Sie die Geräte um oder löschen Sie die Gruppe später.`);
  }

  const carrier = carrierOf(me);
  const entry = await appendLedger(
    ctx.pool,
    {
      kind: 'ADMIN',
      payload: {
        type: 'group_delete',
        group: { id: group.id, tenantId: group.tenantId, parentId: group.parentId, name: group.name },
        ...actorOf(carrier),
      },
    },
    ctx.anchors,
  );

  const deleted = await ctx.prisma.deviceGroup.delete({
    where: { id: group.id },
  });
  if (!deleted) {
    throw new Refused(`Die Gruppe wurde inzwischen verändert. Bitte die Liste neu laden.`);
  }

  return { ledgerSeq: entry.seq.toString(), groupId: group.id };
}
