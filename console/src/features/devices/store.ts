import type { PrismaClient } from '../../generated/prisma/client';
import type { Pool } from 'pg';
import type { Zone } from '../../lib/zones';
import type { AnchorSource } from '../ledger/ledger';
import type { DeviceState } from './identity';

// What a device message brings along from its request.
export type DeviceContext = {
  zone: Zone;
  // The tag of the client address (src/lib/addressTag.ts). The address itself is stored nowhere.
  addressTag: string;
  // The tag of any address, with the key of the process. The endpoints use it for the address of the other side that a
  // report names (peer_tag): the same function and key as for addressTag, so that the two tags can be compared.
  tagOf(address: string): string;
  pool: Pool;
  prisma: PrismaClient;
  // The source of the newest anchor; every append takes it from here.
  anchors: AnchorSource;
  // Decides whether a new device may register: the request layer fills in the budgets of the address and of the process.
  admitRegistration(): Promise<void>;
  // Decides whether a report may be appended to the chain: the budget of the process for appends.
  admitAppend(): Promise<void>;
};

export type DeviceRecord = {
  id: string;
  rustdesk_id: string;
  device_uuid: string;
  zone: Zone;
  state: DeviceState;
  tenant_id: string | null;
  // The tag of the client address as the row holds it after this message.
  address_tag_last: string | null;
  // The tag of this message differs from the one the row held before it. The comparison starts with the second
  // message: the one that creates the row says false, because there was no address before it.
  addressChanged: boolean;
};

// What a heartbeat says about the device. Of a row that exists already, the device interface writes nothing else
// that the device sent.
export type Seen = { lastSeenAt?: Date; clientVersion?: string };

export type Inventory = { hostname?: string; os?: string; cpu?: string; memory?: string; username?: string };

// Prisma knows zone and state as text; the database allows only the values of the two types.
type Row = {
  id: string; rustdesk_id: string; device_uuid: string; zone: string; state: string; tenant_id: string | null;
  address_tag_last: string | null;
};
const RECORD = { id: true, rustdesk_id: true, device_uuid: true, zone: true, state: true, tenant_id: true, address_tag_last: true };
const toRecord = (row: Row): DeviceRecord =>
  ({ ...row, zone: row.zone as Zone, state: row.state as DeviceState, addressChanged: false });
const isUniqueViolation = (error: unknown): boolean =>
  typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 'P2002';

// A device is known when RustDesk ID and UUID match a row. An unknown pair registers itself as pending.
// A known ID with another UUID never touches the known row: it gets a row of its own. Tenant, state and
// inventory of a known row are never changed from the device interface.
export async function ensureDevice(
  context: DeviceContext,
  report: { id: string; uuid: string },
  seen: Seen = {},
  // The heartbeat and the session reports defer the changed-tag write: its entry must stand in the chain first
  // (wave 6, E6; endpoints.ts).
  options: { deferTag?: boolean } = {},
): Promise<DeviceRecord> {
  const key = { rustdesk_id: report.id, device_uuid: report.uuid, zone: context.zone };
  const where = { rustdesk_id_device_uuid_zone: key };
  const found = await context.prisma.device.findUnique({ where, select: RECORD });
  if (found) return touch(context, found, seen, options);
  // Every message that found no row asks for admission before it inserts, so a message that loses the race for the
  // row has cost a point as well: two first messages of one device cost two. That only narrows the budget.
  await context.admitRegistration();
  try {
    const created = await context.prisma.device.create({
      data: {
        ...key,
        state: 'pending',
        first_seen_at: new Date(),
        last_seen_at: seen.lastSeenAt ?? null,
        client_version: seen.clientVersion || null,
        address_tag_last: context.addressTag,
      },
      select: RECORD,
    });
    // No alarm from the message that creates the row: nothing was seen before it, so nothing is compared.
    return toRecord(created);
  } catch (error) {
    // Two first messages of one device can arrive together; the second one lost the race for the row and goes on
    // like any known device, so that what it saw is not lost.
    const raced = isUniqueViolation(error) ? await context.prisma.device.findUnique({ where, select: RECORD }) : null;
    if (!raced) throw error;
    return touch(context, raced, seen, options);
  }
}

// What a message writes on a row that exists: the time it was seen, the version it sent, and the address tag when it
// differs. An empty version counts as a missing one. A row without a tag so far (written by hand) gets the tag
// without an alarm: nothing was seen before it. With deferTag the report holds back the changed-tag write until
// its entry stands in the chain; the first tag of a row needs no entry and is written as ever.
async function touch(context: DeviceContext, row: Row, seen: Seen, options: { deferTag?: boolean } = {}): Promise<DeviceRecord> {
  const noAddressBefore = row.address_tag_last === null;
  const addressChanged = !noAddressBefore && context.addressTag !== row.address_tag_last;
  const writeTag = noAddressBefore || (addressChanged && options.deferTag !== true);
  if (seen.lastSeenAt || writeTag) {
    await context.prisma.device.update({
      where: { id: row.id },
      data: {
        ...(seen.lastSeenAt
          ? { last_seen_at: seen.lastSeenAt, ...(seen.clientVersion ? { client_version: seen.clientVersion } : {}) }
          : {}),
        // The address tag is the one thing a report changes on a known row: the server saw it, the device did not send it.
        ...(writeTag ? { address_tag_last: context.addressTag } : {}),
      },
    });
  }
  // A held-back tag leaves the row as it is; addressChanged names the change the entry has to carry first.
  return { ...toRecord(row), address_tag_last: writeTag ? context.addressTag : row.address_tag_last, addressChanged };
}

// The inventory is a complete picture: a field the device did not send is cleared.
export async function saveInventory(prisma: PrismaClient, deviceId: string, inventory: Inventory): Promise<void> {
  const blank = (value: string | undefined) => (value ? value : null);
  await prisma.device.update({
    where: { id: deviceId },
    data: {
      hostname: blank(inventory.hostname),
      os: blank(inventory.os),
      cpu: blank(inventory.cpu),
      memory: blank(inventory.memory),
      username: blank(inventory.username),
    },
  });
}

// Ordered by zone, RustDesk ID and UUID, each with the name of its tenant.
export async function listDevices(prisma: PrismaClient) {
  return prisma.device.findMany({
    orderBy: [{ zone: 'asc' }, { rustdesk_id: 'asc' }, { device_uuid: 'asc' }],
    include: { tenant: { select: { name: true } } },
  });
}
