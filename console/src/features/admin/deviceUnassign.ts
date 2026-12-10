import type { Context } from '../auth/context';
import { Refused } from '../auth/route';
import type { SignedIn } from '../auth/sessions';
import {
  UNASSIGN_GUARD_SENTENCE,
  deviceHasConnectionEvidence,
  unassignStateSentence,
  unassignVerdict,
} from '../devices/unassignRule';
import { appendLedger } from '../ledger/ledger';
import { actorOf, carrierOf } from '../persons/entry';
import { UUID_RE } from './devices';

// The single path of an unassignment (wave 7, §4.4), in the order of the blueprint: the shape of the id, the
// row, the pure rule, the tenant it points at, the guard, the entry, the guarded row change. The command line
// refuses with the same sentences — they live with the rule (unassignRule.ts).

export async function unassignDeviceTenant(
  ctx: Pick<Context, 'prisma' | 'pool' | 'anchors'>,
  me: SignedIn,
  args: { deviceId: string },
): Promise<{ ledgerSeq: string; deviceId: string; previousTenantId: string; state: 'pending' }> {
  if (!UUID_RE.test(args.deviceId)) {
    throw new Refused('Ungültige Geräte-Kennung.');
  }

  const device = await ctx.prisma.device.findUnique({ where: { id: args.deviceId } });
  if (!device) throw new Refused('Dieses Gerät wurde nicht gefunden.', 404);

  const verdict = unassignVerdict(device);
  if (!verdict.ok) throw new Refused(unassignStateSentence(verdict.state));

  // The tenant the row points at is read detached (§4.4 step 2a): the entry has to name the tenant the
  // assignment is taken from. The rule has spoken above and carries the id — one that is gone means the
  // row of the tenant was deleted (LR-10), and the step cannot write its entry.
  const tenant = await ctx.prisma.tenant.findUnique({ where: { id: verdict.tenantId } });
  if (!tenant) {
    throw new Refused('Der Mandant dieses Geräts wurde nicht gefunden. Ohne ihn kann die Rücknahme ihren Eintrag nicht schreiben.', 404);
  }

  // The guard (§4.4 step 4): connection evidence refuses the step before the append — the chain keeps no
  // entry of this attempt, unlike a refused assignment, because nothing was begun.
  if (await deviceHasConnectionEvidence(ctx.pool, device)) {
    throw new Refused(UNASSIGN_GUARD_SENTENCE);
  }

  const carrier = carrierOf(me);
  const entry = await appendLedger(
    ctx.pool,
    {
      kind: 'ADMIN',
      payload: {
        type: 'device_unassign',
        device: { id: device.id, rustdesk_id: device.rustdesk_id, device_uuid: device.device_uuid, zone: device.zone },
        tenant: { id: tenant.id, name: tenant.name, kind: tenant.kind },
        previous_state: device.state,
        // No previous_tenant_id: the tenant part above names the one taken back (§4.5).
        ...actorOf(carrier),
      },
    },
    ctx.anchors,
  );

  // The row only moves while it still shows the state the operator saw (AT-W6-25): a concurrent change has
  // won, and this attempt stands in the chain without having changed the device. From disabled the row goes
  // to pending, the lock falls with the assignment (LR-3).
  const changed = await ctx.prisma.device.updateMany({
    where: { id: device.id, state: device.state },
    data: { tenant_id: null, state: 'pending' },
  });
  if (changed.count !== 1) {
    throw new Refused(`Das Gerät wurde inzwischen verändert. Ihr Versuch steht als Eintrag #${entry.seq}.`, 409);
  }

  return { ledgerSeq: entry.seq.toString(), deviceId: device.id, previousTenantId: tenant.id, state: 'pending' };
}
