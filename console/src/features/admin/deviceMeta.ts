import type { Context } from '../auth/context';
import { Refused } from '../auth/route';
import type { SignedIn } from '../auth/sessions';
import { appendLedger } from '../ledger/ledger';
import { actorOf, carrierOf } from '../persons/entry';

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type UpdateDeviceMetaArgs = {
  deviceId: string;
  alias?: string | null;
  notes?: string | null;
  groupId?: string | null;
};

// Aktualisiert die metapfelnden Felder eines Geräts (Alias, Notizen, Gruppe). RBAC muss der Aufrufer vorab prüfen
// (mayChange). Der Ledger erhält einen Eintrag, sobald sich etwas ändert.
export async function updateDeviceMeta(
  ctx: Pick<Context, 'prisma' | 'pool' | 'anchors'>,
  me: SignedIn,
  args: UpdateDeviceMetaArgs,
): Promise<{ ledgerSeq: string; deviceId: string; changed: string[] }> {
  if (!UUID_RE.test(args.deviceId)) {
    throw new Refused('Ungültige Geräte-Kennung.');
  }

  const device = await ctx.prisma.device.findUnique({ where: { id: args.deviceId } });
  if (!device) throw new Refused('Dieses Gerät wurde nicht gefunden.', 404);

  if (args.groupId !== undefined && args.groupId !== null && !UUID_RE.test(args.groupId)) {
    throw new Refused('Ungültige Gruppen-Kennung.');
  }
  if (args.groupId !== null && args.groupId !== undefined) {
    const group = await ctx.prisma.deviceGroup.findUnique({ where: { id: args.groupId } });
    if (!group) throw new Refused('Diese Gruppe wurde nicht gefunden.', 404);
    if (group.tenantId !== device.tenant_id) {
      throw new Refused('Diese Gruppe gehört zu einem anderen Mandanten.');
    }
  }

  const changes: string[] = [];
  const data: Record<string, unknown> = {};
  if (args.alias !== undefined && args.alias !== device.alias) {
    data.alias = args.alias === '' ? null : args.alias;
    changes.push('alias');
  }
  if (args.notes !== undefined && args.notes !== device.notes) {
    data.notes = args.notes === '' ? null : args.notes;
    changes.push('notes');
  }
  if (args.groupId !== undefined && args.groupId !== device.group_id) {
    data.group_id = args.groupId;
    changes.push('group');
  }

  if (changes.length === 0) {
    return { ledgerSeq: '-', deviceId: device.id, changed: [] };
  }

  const carrier = carrierOf(me);
  const entry = await appendLedger(
    ctx.pool,
    {
      kind: 'ADMIN',
      payload: {
        type: 'device_meta',
        device: { id: device.id, rustdesk_id: device.rustdesk_id, device_uuid: device.device_uuid, zone: device.zone },
        changes,
        previous: { alias: device.alias, notes: device.notes, group_id: device.group_id },
        ...actorOf(carrier),
      },
    },
    ctx.anchors,
  );

  const changed = await ctx.prisma.device.updateMany({
    where: { id: device.id },
    data,
  });
  if (changed.count !== 1) {
    throw new Refused(`Das Gerät wurde inzwischen verändert. Bitte die Liste neu laden.`);
  }

  return { ledgerSeq: entry.seq.toString(), deviceId: device.id, changed: changes };
}
