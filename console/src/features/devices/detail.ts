import type { Context } from '../auth/context';
import { attachAssignEffects, summarizeRow, type AuditEntryView, type RawLedgerRow } from '../audit/service';

// The readers of the device detail page (wave 6, §3.2.2): one query per section with the exact predicates, each
// with `ORDER BY seq DESC LIMIT n` in SQL — without COUNT, without DISTINCT, without OFFSET. `queryAuditLedger`
// does not serve here: its device filter is a substring search that limits before it is exact, and it counts for
// every call what the page never shows.

// The identifier of the URL: the row id of the console. A path that is not a UUID never reaches the database
// (AT-W6-13); the page checks the form before it loads anything.
export const DEVICE_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type DeviceDetailRow = {
  id: string;
  rustdeskId: string;
  deviceUuid: string;
  zone: string;
  state: string;
  hostname: string | null;
  os: string | null;
  cpu: string | null;
  memory: string | null;
  username: string | null;
  clientVersion: string | null;
  addressTagLast: string | null;
  firstSeenAt: string;
  lastSeenAt: string | null;
  tenant: { id: string; name: string; kind: string; contractStatus: string } | null;
  group: { id: string; name: string } | null;
  alias: string | null;
  notes: string | null;
  managementMode: string;
};

// The row itself, with its tenant. The page reads over the console id: the stable key the list already carries
// (§3.2.1) — never over the RustDesk id, which several UUIDs can share.
export async function readDeviceDetail(
  ctx: Pick<Context, 'prisma'>,
  id: string,
): Promise<DeviceDetailRow | null> {
  const d = await ctx.prisma.device.findUnique({
    where: { id },
    include: {
      tenant: { select: { id: true, name: true, kind: true, contract_status: true } },
      group: { select: { id: true, name: true } },
    },
  });
  if (!d) return null;
  return {
    id: d.id,
    rustdeskId: d.rustdesk_id,
    deviceUuid: d.device_uuid,
    zone: d.zone,
    state: d.state,
    hostname: d.hostname,
    os: d.os,
    cpu: d.cpu,
    memory: d.memory,
    username: d.username,
    clientVersion: d.client_version,
    addressTagLast: d.address_tag_last,
    firstSeenAt: d.first_seen_at.toISOString(),
    lastSeenAt: d.last_seen_at ? d.last_seen_at.toISOString() : null,
    tenant: d.tenant
      ? { id: d.tenant.id, name: d.tenant.name, kind: d.tenant.kind, contractStatus: d.tenant.contract_status }
      : null,
    group: d.group ? { id: d.group.id, name: d.group.name } : null,
    alias: d.alias,
    notes: d.notes,
    managementMode: d.management_mode,
  };
}

// The administrative history of ONE device: the entries that name its console id in their device part. The
// labels of the page are the ones of the audit log — the rows are `AuditEntryView`, and the effect lines of the
// assignments (§3.1.4) travel with them.
export async function readDeviceHistory(pool: Context['pool'], deviceId: string, n: number): Promise<AuditEntryView[]> {
  const { rows } = await pool.query<RawLedgerRow>(
    `SELECT seq, hash, hash_vorgaenger, art, nutzlast_canonical, erstellt_am
     FROM public.ledger_entry
     WHERE art = 'ADMIN' AND nutzlast->'device'->>'id' = $1
     ORDER BY seq DESC LIMIT $2`,
    [deviceId, n],
  );
  const entries = rows.map(summarizeRow);
  await attachAssignEffects(pool, entries);
  return entries;
}

export type AddressChangeRead = { changed: boolean; receivedAt: string | null };

// The address change of ONE device (AT-W6-15): only an exact report entry whose identity triple — RustDesk id,
// device UUID, zone — is the one of this row. Three conditions with "and", never one alone or an "or": a device
// with the same id elsewhere must not light the pill of this row. The reader returns the flag and the time of
// the report, no address (§3.2.2).
export async function readAddressChange(
  pool: Context['pool'],
  triple: { rustdeskId: string; deviceUuid: string; zone: string },
): Promise<AddressChangeRead> {
  const { rows } = await pool.query<{ received_at: string | null }>(
    `SELECT nutzlast->'observed'->>'received_at' AS received_at
     FROM public.ledger_entry
     WHERE art = 'SESSION'
       AND nutzlast->'observed'->>'address_changed' = 'true'
       AND nutzlast->'reported'->>'id' = $1
       AND nutzlast->'reported'->>'uuid' = $2
       AND nutzlast->'observed'->>'zone' = $3
     ORDER BY seq DESC LIMIT 1`,
    [triple.rustdeskId, triple.deviceUuid, triple.zone],
  );
  const first = rows[0];
  return { changed: rows.length > 0, receivedAt: first?.received_at ?? null };
}
