import { randomUUID } from 'node:crypto';
import type { Context } from '../auth/context';
import { Refused } from '../auth/route';
import type { SignedIn } from '../auth/sessions';
import { onlineStatus, type OnlineStatus } from '../devices/status';
import { assignVerdict } from '../devices/assignRule';
import { lockSentence, lockVerdict } from '../devices/lockRule';
import { TENANT_NAME_SENTENCE, tenantContractStatus, tenantNameVerdict } from '../devices/tenantRule';
import { appendLedger } from '../ledger/ledger';
import { actorOf, carrierOf } from '../persons/entry';
import { describeFailure } from '../../lib/failure';

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type AdminDeviceRow = {
  id: string;
  rustdeskId: string;
  deviceUuid: string;
  zone: string;
  state: 'pending' | 'active' | 'disabled';
  onlineStatus: OnlineStatus;
  tenantId: string | null;
  tenantName: string | null;
  tenantKind: string | null;
  groupId: string | null;
  groupName: string | null;
  managementMode: string;
  alias: string | null;
  notes: string | null;
  hostname: string | null;
  os: string | null;
  cpu: string | null;
  memory: string | null;
  username: string | null;
  clientVersion: string | null;
  firstSeenAt: string;
  lastSeenAt: string | null;
  addressTagLast: string | null;
  addressChanged: boolean;
};

export type AdminTenantRow = {
  id: string;
  kind: string;
  name: string;
  contractStatus: string;
  deviceCount: number;
};

export type DevicesDashboardData = {
  devices: AdminDeviceRow[];
  tenants: AdminTenantRow[];
  summary: {
    total: number;
    online: number;
    pending: number;
    offline: number;
    disabled: number;
    addressAlarms: number;
  };
};

export async function listAdminDevices(
  ctx: Pick<Context, 'prisma' | 'pool'>,
  now: Date = new Date(),
): Promise<DevicesDashboardData> {
  const [rawDevices, rawTenants, alarmRows] = await Promise.all([
    ctx.prisma.device.findMany({
      orderBy: [{ state: 'desc' }, { zone: 'asc' }, { rustdesk_id: 'asc' }],
      include: {
        tenant: { select: { id: true, name: true, kind: true } },
        group: { select: { id: true, name: true } },
      },
    }),
    ctx.prisma.tenant.findMany({
      orderBy: [{ kind: 'desc' }, { name: 'asc' }],
      include: { _count: { select: { devices: true } } },
    }),
    // The identity triple of the reports (reported.id, reported.uuid, observed.zone): a report never carries the
    // row id of the console, so the reader follows the same three identifiers the writers wrote (wave 6, E6).
    ctx.pool.query<{ rustdesk_id: string | null; device_uuid: string | null; zone: string | null }>(`
      SELECT DISTINCT
        nutzlast->'reported'->>'id' AS rustdesk_id,
        nutzlast->'reported'->>'uuid' AS device_uuid,
        nutzlast->'observed'->>'zone' AS zone
      FROM public.ledger_entry
      WHERE art = 'SESSION' AND nutzlast->'observed'->>'address_changed' = 'true'
    `),
  ]);

  const alarmed = new Set(
    alarmRows.rows
      .filter((r): r is { rustdesk_id: string; device_uuid: string; zone: string } =>
        r.rustdesk_id !== null && r.device_uuid !== null && r.zone !== null)
      .map((r) => `${r.rustdesk_id}|${r.device_uuid}|${r.zone}`),
  );

  const devices: AdminDeviceRow[] = rawDevices.map((d) => ({
    id: d.id,
    rustdeskId: d.rustdesk_id,
    deviceUuid: d.device_uuid,
    zone: d.zone,
    state: d.state as AdminDeviceRow['state'],
    onlineStatus: onlineStatus(d.last_seen_at, now),
    tenantId: d.tenant_id,
    tenantName: d.tenant?.name ?? null,
    tenantKind: d.tenant?.kind ?? null,
    groupId: d.group_id,
    groupName: d.group?.name ?? null,
    managementMode: d.management_mode,
    alias: d.alias,
    notes: d.notes,
    hostname: d.hostname,
    os: d.os,
    cpu: d.cpu,
    memory: d.memory,
    username: d.username,
    clientVersion: d.client_version,
    firstSeenAt: d.first_seen_at.toISOString(),
    lastSeenAt: d.last_seen_at ? d.last_seen_at.toISOString() : null,
    addressTagLast: d.address_tag_last,
    addressChanged: alarmed.has(`${d.rustdesk_id}|${d.device_uuid}|${d.zone}`),
  }));

  const tenants: AdminTenantRow[] = rawTenants.map((t) => ({
    id: t.id,
    kind: t.kind,
    name: t.name,
    contractStatus: t.contract_status,
    deviceCount: t._count.devices,
  }));

  const summary = {
    total: devices.length,
    online: devices.filter((d) => d.state === 'active' && d.onlineStatus === 'online').length,
    pending: devices.filter((d) => d.state === 'pending').length,
    offline: devices.filter((d) => d.state === 'active' && d.onlineStatus !== 'online').length,
    disabled: devices.filter((d) => d.state === 'disabled').length,
    addressAlarms: devices.filter((d) => d.addressChanged).length,
  };

  return { devices, tenants, summary };
}

export async function assignDeviceTenant(
  ctx: Pick<Context, 'prisma' | 'pool' | 'anchors'>,
  me: SignedIn,
  args: { deviceId: string; tenantId: string },
): Promise<{ ledgerSeq: string; deviceId: string; tenantId: string; state: 'active' }> {
  if (!UUID_RE.test(args.deviceId) || !UUID_RE.test(args.tenantId)) {
    throw new Refused('Ungültige Geräte- oder Mandanten-Kennung.');
  }

  const [device, tenant] = await Promise.all([
    ctx.prisma.device.findUnique({ where: { id: args.deviceId } }),
    ctx.prisma.tenant.findUnique({ where: { id: args.tenantId } }),
  ]);

  if (!device) throw new Refused('Dieses Gerät wurde nicht gefunden.', 404);
  if (!tenant) throw new Refused('Dieser Mandant wurde nicht gefunden.', 404);

  // Only a waiting device of the tenant's zone is assigned — the one rule the single path and the batch share
  // (the command line refuses the same way).
  const verdict = assignVerdict(device, tenant);
  if (!verdict.ok) {
    throw new Refused(
      verdict.reason === 'state'
        ? `Das Gerät ist nicht wartend (Zustand „${device.state}“). Nur wartende Geräte lassen sich zuordnen.`
        : `Zone-Konflikt: Gerät liegt in Zone "${device.zone}", Mandant ist "${tenant.kind === 'internal' ? 'Intern' : 'Kunde'}".`,
    );
  }

  const carrier = carrierOf(me);
  const entry = await appendLedger(
    ctx.pool,
    {
      kind: 'ADMIN',
      payload: {
        type: 'device_assign',
        device: { id: device.id, rustdesk_id: device.rustdesk_id, device_uuid: device.device_uuid, zone: device.zone },
        tenant: { id: tenant.id, name: tenant.name, kind: tenant.kind },
        previous_state: device.state,
        previous_tenant_id: device.tenant_id,
        ...actorOf(carrier),
      },
    },
    ctx.anchors,
  );

  // The row only moves while it still shows the state the operator saw (wave 6, AT-W6-25): a concurrent
  // assignment has won, and this attempt stands in the chain without having changed the device.
  const changed = await ctx.prisma.device.updateMany({
    where: { id: device.id, state: device.state },
    data: { tenant_id: tenant.id, state: 'active' },
  });
  if (changed.count !== 1) {
    throw new Refused(`Das Gerät wurde inzwischen verändert. Ihr Versuch steht als Eintrag #${entry.seq}.`, 409);
  }

  return { ledgerSeq: entry.seq.toString(), deviceId: device.id, tenantId: tenant.id, state: 'active' };
}

export async function updateDeviceState(
  ctx: Pick<Context, 'prisma' | 'pool' | 'anchors'>,
  me: SignedIn,
  args: { deviceId: string; state: 'active' | 'disabled' },
): Promise<{ ledgerSeq: string; deviceId: string; state: 'active' | 'disabled' }> {
  if (!UUID_RE.test(args.deviceId)) {
    throw new Refused('Ungültige Geräte-Kennung.');
  }
  if (args.state !== 'active' && args.state !== 'disabled') {
    throw new Refused('Zustand muss "active" oder "disabled" sein.');
  }

  const device = await ctx.prisma.device.findUnique({ where: { id: args.deviceId } });
  if (!device) throw new Refused('Dieses Gerät wurde nicht gefunden.', 404);
  if (device.state === args.state) {
    throw new Refused(`Das Gerät ist bereits ${args.state === 'active' ? 'freigegeben' : 'gesperrt'}.`);
  }
  if (args.state === 'active' && !device.tenant_id) {
    throw new Refused('Bitte ordnen Sie dem Gerät zuerst einen Mandanten zu, bevor es freigegeben wird.');
  }
  // The lock needs a tenant in the row (lockRule.ts): locked without one, the device would have no way back.
  // The refusal comes before the entry.
  const lock = lockVerdict(device);
  if (args.state === 'disabled' && !lock.ok) throw new Refused(lockSentence(lock.state));

  const carrier = carrierOf(me);
  const entry = await appendLedger(
    ctx.pool,
    {
      kind: 'ADMIN',
      payload: {
        type: args.state === 'active' ? 'device_enable' : 'device_disable',
        device: { id: device.id, rustdesk_id: device.rustdesk_id, device_uuid: device.device_uuid, zone: device.zone },
        previous_state: device.state,
        ...actorOf(carrier),
      },
    },
    ctx.anchors,
  );

  // Locking and freeing write only while the row still shows the state the operator saw (AT-W6-25).
  const changed = await ctx.prisma.device.updateMany({
    where: { id: device.id, state: device.state },
    data: { state: args.state },
  });
  if (changed.count !== 1) {
    throw new Refused(`Das Gerät wurde inzwischen verändert. Ihr Versuch steht als Eintrag #${entry.seq}.`, 409);
  }

  return { ledgerSeq: entry.seq.toString(), deviceId: device.id, state: args.state };
}

export async function createCustomerTenant(
  ctx: Pick<Context, 'prisma' | 'pool' | 'anchors'>,
  me: SignedIn,
  args: { name: string; contractStatus?: string },
): Promise<{ ledgerSeq: string; tenant: AdminTenantRow }> {
  // The rule of the name and the contract status stands in tenantRule.ts, shared with the command line.
  const verdict = tenantNameVerdict(args.name);
  if (!verdict.ok) throw new Refused(TENANT_NAME_SENTENCE);
  const { name } = verdict;
  const contractStatus = tenantContractStatus(args.contractStatus);
  const tenantId = randomUUID();
  const carrier = carrierOf(me);

  const entry = await appendLedger(
    ctx.pool,
    {
      kind: 'ADMIN',
      payload: {
        type: 'tenant_add',
        tenant: { id: tenantId, name, kind: 'customer', contract_status: contractStatus },
        ...actorOf(carrier),
      },
    },
    ctx.anchors,
  );

  try {
    await ctx.prisma.tenant.create({
      data: { id: tenantId, kind: 'customer', name, contract_status: contractStatus },
    });
  } catch (error) {
    throw new Refused(`Der Mandant konnte nicht gespeichert werden (${describeFailure(error)}).`);
  }

  return {
    ledgerSeq: entry.seq.toString(),
    tenant: { id: tenantId, kind: 'customer', name, contractStatus, deviceCount: 0 },
  };
}
