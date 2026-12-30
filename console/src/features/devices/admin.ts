import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import type { PrismaClient } from '../../generated/prisma/client';
import type { Zone } from '../../lib/zones';
import { describeFailure } from '../../lib/failure';
import { appendLedger, type AnchorSource } from '../ledger/ledger';
import { UNASSIGN_GUARD_SENTENCE, deviceHasConnectionEvidence, unassignStateSentence, unassignVerdict } from '../devices/unassignRule';
import { lockSentence, lockVerdict } from './lockRule';
import { TENANT_NAME_SENTENCE, tenantContractStatus, tenantNameVerdict } from './tenantRule';
import type { TenantKind } from './identity';
import type { DeviceRecord } from './store';

// A refusal that is shown to the operator as it is.
export class AdminError extends Error {}

export type AdminDb = { pool: Pool; prisma: PrismaClient };

// Who carries a change: the name given with --by, and the account of the operating system the command runs under.
export type Actor = { by: string; osUser: string };

const looksLikeUuid = (value: string): boolean => /^[0-9a-f-]{36}$/i.test(value);

async function findTenant(prisma: PrismaClient, nameOrId: string) {
  // A name that is no UUID must not reach the uuid column: the database would refuse the whole statement.
  const tenants = await prisma.tenant.findMany({
    where: { OR: [{ name: nameOrId }, ...(looksLikeUuid(nameOrId) ? [{ id: nameOrId }] : [])] },
  });
  if (tenants.length === 0) throw new AdminError(`Es gibt keinen Kunden mit dem Namen oder der Kennung „${nameOrId}“.`);
  if (tenants.length > 1) throw new AdminError(`Der Name „${nameOrId}“ nennt mehrere Kunden. Die Kennung des Kunden angeben.`);
  return tenants[0];
}

// The ledger entry comes first: nothing is changed without an entry before it. Fails the change after it,
// the entry stays as the record of the attempt, and a second call appends an entry of its own. What the rule of
// the page refuses is refused before the entry: a tenant the page would not make leaves no trace.
export async function addTenant(
  db: AdminDb,
  args: { name: string; kind: TenantKind; contractStatus?: string },
  actor: Actor,
  anchors: AnchorSource,
): Promise<{ ledgerSeq: bigint; tenantId: string; name: string; contractStatus: string }> {
  const verdict = tenantNameVerdict(args.name);
  if (!verdict.ok) throw new AdminError(TENANT_NAME_SENTENCE);
  const { name } = verdict;
  const contractStatus = tenantContractStatus(args.contractStatus);
  if (args.kind === 'internal') {
    // The migration creates the one internal customer. A second one would split the devices of the owner.
    const internal = await db.prisma.tenant.findFirst({ where: { kind: 'internal' } });
    if (internal) {
      throw new AdminError(`Es gibt bereits einen internen Kunden („${internal.name}“, Kennung ${internal.id}). Einen zweiten gibt es nicht.`);
    }
  }
  const tenantId = randomUUID();
  const entry = await appendLedger(db.pool, {
    kind: 'ADMIN',
    payload: {
      type: 'tenant_add',
      tenant: { id: tenantId, name, kind: args.kind, contract_status: contractStatus },
      by: actor.by,
      os_user: actor.osUser,
    },
  }, anchors);
  try {
    await db.prisma.tenant.create({ data: { id: tenantId, name, kind: args.kind, contract_status: contractStatus } });
  } catch (error) {
    // Name and code of the failure only: its message can quote the name.
    throw new AdminError(`Der Kunde wurde nicht gespeichert (${describeFailure(error)}). Der Versuch steht in der Kette als Eintrag ${entry.seq}.`);
  }
  return { ledgerSeq: entry.seq, tenantId, name, contractStatus };
}

// The devices of a RustDesk ID: those whose UUID begins with the given prefix, and all of them. A state narrows
// the first group; the second group stays every device of the ID, so that a refusal can say which state it found.
// Ordered by UUID, so that the message names the beginnings always in the same order. Between brackets, to be copied
// whole.
async function devicesByPrefix(prisma: PrismaClient, rustdeskId: string, uuidPrefix: string, state?: string) {
  const all = await prisma.device.findMany({ where: { rustdesk_id: rustdeskId }, orderBy: { device_uuid: 'asc' } });
  return {
    matching: all.filter(
      (device) => device.device_uuid.startsWith(uuidPrefix) && (state === undefined || device.state === state),
    ),
    all,
  };
}

export async function assignDevice(
  db: AdminDb,
  args: { rustdeskId: string; uuidPrefix: string; tenant: string },
  actor: Actor,
  anchors: AnchorSource,
): Promise<{ ledgerSeq: bigint; device: DeviceRecord }> {
  const tenant = await findTenant(db.prisma, args.tenant);
  const { matching: waiting, all } = await devicesByPrefix(db.prisma, args.rustdeskId, args.uuidPrefix, 'pending');
  if (waiting.length === 0) {
    const known = all[0];
    throw new AdminError(known
      ? `Das Gerät [${args.rustdeskId}] ist nicht wartend (Zustand „${known.state}“). Nur wartende Geräte lassen sich zuordnen.`
      : `Es gibt kein wartendes Gerät mit der RustDesk-ID [${args.rustdeskId}].`);
  }
  if (waiting.length > 1) {
    const uuids = waiting.map((device) => `[${device.device_uuid.slice(0, 12)}]`).join(', ');
    throw new AdminError(`Die RustDesk-ID [${args.rustdeskId}] nennt ${waiting.length} wartende Geräte (${uuids}). Den Anfang der UUID mit --uuid angeben.`);
  }
  const device = waiting[0];
  // The owner's own devices belong to the internal tenant and to no customer: a slip here would show them to technicians later.
  if ((tenant.kind === 'internal') !== (device.zone === 'intern')) {
    throw new AdminError(`Das Gerät steht in der Zone ${device.zone}, der Kunde ist ${tenant.kind === 'internal' ? 'intern' : 'ein Kunde'}. Das passt nicht zusammen.`);
  }
  const entry = await appendLedger(db.pool, {
    kind: 'ADMIN',
    payload: {
      type: 'device_assign',
      device: { id: device.id, rustdesk_id: device.rustdesk_id, device_uuid: device.device_uuid, zone: device.zone },
      tenant: { id: tenant.id, name: tenant.name, kind: tenant.kind },
      by: actor.by,
      os_user: actor.osUser,
    },
  }, anchors);
  // Still waiting: a second admin may have assigned the device between the lookup and this line.
  const changed = await db.prisma.device.updateMany({
    where: { id: device.id, state: 'pending' },
    data: { tenant_id: tenant.id, state: 'active' },
  });
  if (changed.count !== 1) throw new AdminError(`Das Gerät wurde zwischenzeitlich anders zugeordnet. Der Versuch steht in der Kette als Eintrag ${entry.seq}.`);
  return {
    ledgerSeq: entry.seq,
    device: {
      id: device.id, rustdesk_id: device.rustdesk_id, device_uuid: device.device_uuid, zone: device.zone as Zone, state: 'active',
      tenant_id: tenant.id, address_tag_last: device.address_tag_last, addressChanged: false,
    },
  };
}

// Locks a device or gives it back, the same rules as on the devices page, carried by the command line. A locked
// device stays known, but its reports no longer reach the chain (endpoints.ts asks the state before every append).
// Giving it back needs a customer: no device without one goes active again.
export async function setDeviceState(
  db: AdminDb,
  args: { rustdeskId: string; uuidPrefix: string; state: 'active' | 'disabled' },
  actor: Actor,
  anchors: AnchorSource,
): Promise<{ ledgerSeq: bigint; device: DeviceRecord }> {
  const { matching, all } = await devicesByPrefix(db.prisma, args.rustdeskId, args.uuidPrefix);
  if (matching.length === 0) {
    throw new AdminError(all.length === 0
      ? `Es gibt kein Gerät mit der RustDesk-ID [${args.rustdeskId}].`
      : `Kein Gerät mit der RustDesk-ID [${args.rustdeskId}] beginnt mit diesem UUID-Anfang.`);
  }
  if (matching.length > 1) {
    const uuids = matching.map((device) => `[${device.device_uuid.slice(0, 12)}]`).join(', ');
    throw new AdminError(`Die RustDesk-ID [${args.rustdeskId}] nennt ${matching.length} Geräte (${uuids}). Den Anfang der UUID mit --uuid angeben.`);
  }
  const device = matching[0];
  if (device.state === args.state) {
    throw new AdminError(`Das Gerät [${device.rustdesk_id}] ist bereits ${args.state === 'active' ? 'freigegeben' : 'gesperrt'}.`);
  }
  if (args.state === 'active' && !device.tenant_id) {
    throw new AdminError(`Das Gerät [${device.rustdesk_id}] gehört keinem Kunden. Erst zuordnen, dann freigeben.`);
  }
  // The lock needs a tenant in the row (lockRule.ts): locked without one, the device would have no way back.
  // The refusal comes before the entry.
  const lock = lockVerdict(device);
  if (args.state === 'disabled' && !lock.ok) throw new AdminError(lockSentence(lock.state));
  const entry = await appendLedger(db.pool, {
    kind: 'ADMIN',
    payload: {
      type: args.state === 'active' ? 'device_enable' : 'device_disable',
      device: { id: device.id, rustdesk_id: device.rustdesk_id, device_uuid: device.device_uuid, zone: device.zone },
      previous_state: device.state,
      by: actor.by,
      os_user: actor.osUser,
    },
  }, anchors);
  // Still in its old state: a second admin may have changed the device between the lookup and this line.
  const changed = await db.prisma.device.updateMany({
    where: { id: device.id, state: device.state },
    data: { state: args.state },
  });
  if (changed.count !== 1) throw new AdminError(`Das Gerät wurde zwischenzeitlich anders verändert. Der Versuch steht in der Kette als Eintrag ${entry.seq}.`);
  return {
    ledgerSeq: entry.seq,
    device: {
      id: device.id, rustdesk_id: device.rustdesk_id, device_uuid: device.device_uuid, zone: device.zone as Zone, state: args.state,
      tenant_id: device.tenant_id, address_tag_last: device.address_tag_last, addressChanged: false,
    },
  };
}

// Takes an assignment back (wave 7), the mirror of assignDevice: the same prefix search with its refusals,
// the rule, the tenant the row points at, the guard against the device's connection evidence, the entry
// first and the guarded row change after it. A disabled device becomes waiting — its lock falls with the
// assignment (LR-3).
export async function unassignDevice(
  db: AdminDb,
  args: { rustdeskId: string; uuidPrefix: string },
  actor: Actor,
  anchors: AnchorSource,
): Promise<{ ledgerSeq: bigint; device: DeviceRecord }> {
  const { matching, all } = await devicesByPrefix(db.prisma, args.rustdeskId, args.uuidPrefix);
  if (matching.length === 0) {
    throw new AdminError(all.length === 0
      ? `Es gibt kein Gerät mit der RustDesk-ID [${args.rustdeskId}].`
      : `Kein Gerät mit der RustDesk-ID [${args.rustdeskId}] beginnt mit diesem UUID-Anfang.`);
  }
  if (matching.length > 1) {
    const uuids = matching.map((device) => `[${device.device_uuid.slice(0, 12)}]`).join(', ');
    throw new AdminError(`Die RustDesk-ID [${args.rustdeskId}] nennt ${matching.length} Geräte (${uuids}). Den Anfang der UUID mit --uuid angeben.`);
  }
  const device = matching[0];
  const verdict = unassignVerdict(device);
  if (!verdict.ok) throw new AdminError(unassignStateSentence(verdict.state));
  const tenant = await db.prisma.tenant.findUnique({ where: { id: verdict.tenantId } });
  if (!tenant) throw new AdminError('Der Mandant dieses Geräts wurde nicht gefunden. Ohne ihn kann die Rücknahme ihren Eintrag nicht schreiben.');
  if (await deviceHasConnectionEvidence(db.pool, device)) throw new AdminError(UNASSIGN_GUARD_SENTENCE);
  const entry = await appendLedger(db.pool, {
    kind: 'ADMIN',
    payload: {
      type: 'device_unassign',
      device: { id: device.id, rustdesk_id: device.rustdesk_id, device_uuid: device.device_uuid, zone: device.zone },
      tenant: { id: tenant.id, name: tenant.name, kind: tenant.kind },
      previous_state: device.state,
      by: actor.by,
      os_user: actor.osUser,
    },
  }, anchors);
  // Still in its old state: a second admin may have changed the device between the lookup and this line.
  const changed = await db.prisma.device.updateMany({
    where: { id: device.id, state: device.state },
    data: { tenant_id: null, state: 'pending' },
  });
  if (changed.count !== 1) throw new AdminError(`Das Gerät wurde zwischenzeitlich anders verändert. Der Versuch steht in der Kette als Eintrag ${entry.seq}.`);
  return {
    ledgerSeq: entry.seq,
    device: {
      id: device.id, rustdesk_id: device.rustdesk_id, device_uuid: device.device_uuid, zone: device.zone as Zone, state: 'pending',
      tenant_id: null, address_tag_last: device.address_tag_last, addressChanged: false,
    },
  };
}
