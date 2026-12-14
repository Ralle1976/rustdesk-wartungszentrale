import type { Pool } from 'pg';
import type { Zone } from '../../lib/zones';
import { appendLedger } from '../ledger/ledger';
import type { DeviceState } from './identity';
import {
  alarmSchema, connectionSchema, fileCount, fileSchema, heartbeatSchema, sysinfoSchema,
  type AlarmReport, type ConnectionReport, type FileReport, type Heartbeat, type Sysinfo,
} from './messages';
import { AppendFailed, type DeviceEndpoint } from './request';
import { ensureDevice, saveInventory, type DeviceContext, type DeviceRecord } from './store';

type Reported = Record<string, string | boolean | undefined>;
type Report = ConnectionReport | FileReport | AlarmReport;

// What the device said and what the server saw are kept apart. Only the server's part carries a time: the clock of
// the server when the entry was made, inside the hashed payload. erstellt_am is set by the database, is part of no
// hash and is unverified metadata.
const observed = (device: DeviceRecord, zone: Zone, addressTag: string, receivedAt: string) => ({
  zone, device_state: device.state, received_at: receivedAt, address_tag: addressTag, address_changed: device.addressChanged,
});

// The key that tells a repeated report from a new one (migration 20261125135000_audit_once): type, device,
// connection, nonce and the action of a connection report, null where a report has none. The client repeats a report
// with the same nonce. JSON text, so that no character of a field can blur the line between two fields.
// A report without a nonce gets no key from its content (decision 42): nothing would tell a second such report from a
// repeat of the first, so the first would have taken the key of every later one, and anyone could have taken the key
// in advance. The time of receipt stands as a last part of its key instead, so that every such report is stored.
export function eventKey(
  type: 'connection' | 'file' | 'alarm',
  report: { id: string; uuid: string; conn_id?: string; nonce?: string; action?: string },
  receivedAt: string,
): string {
  const action = report.action ?? null;
  const key = [type, report.id, report.uuid, report.conn_id ?? null, report.nonce || null, action];
  return JSON.stringify(report.nonce ? key : [...key, receivedAt]);
}

// The address of the other side as the device names it never reaches the chain, which cannot be deleted: only its
// tag, by the same function and key as the tag of the sender, so that the two can be compared (decision 39).
const peerTag = (report: ConnectionReport, context: DeviceContext): string | undefined =>
  report.ip === undefined ? undefined : context.tagOf(report.ip);

// A field the device left out is left out of the ledger as well; canonicalJson refuses undefined.
const only = (report: Reported): Reported =>
  Object.fromEntries(Object.entries(report).filter((entry): entry is [string, string | boolean] => entry[1] !== undefined));

// The answer the client waits for after a report: 200 with an empty body (stage 1 report, section 4).
const stored = () => new Response(null, { status: 200 });

// Counted events of the audit endpoints. Every line says what happened and how often, and no field of a device.
const notAppended: Record<Exclude<DeviceState, 'active'>, number> = { pending: 0, disabled: 0 };
const skipped = (state: Exclude<DeviceState, 'active'>): Response => {
  notAppended[state] += 1;
  console.info(`audit report of a ${state} device not appended (${notAppended[state]} so far)`);
  return stored();
};

let withoutNonce = 0;
// A report without a nonce is stored every time it comes: a repeat of it is a second entry. Counted, so that the
// operator sees how many reports the chain takes without the protection against repeats.
const noNonce = (): void => {
  withoutNonce += 1;
  console.info(`audit report without nonce, stored by its time of receipt (${withoutNonce} so far)`);
};

// The database refused the row because the report is in the chain already: the unique index on the event key.
const isRepeat = (error: unknown): boolean =>
  typeof error === 'object' && error !== null && (error as { constraint?: unknown }).constraint === 'ledger_entry_ereignis_once';

let repeats = 0;
// The answer to the first attempt was lost and the client sent the report again: it is stored, once.
const repeated = (): Response => {
  repeats += 1;
  console.info(`audit report received again, the entry in the chain counts (${repeats} so far)`);
  return stored();
};

// The entry a refused repeat points at: the unique index on the event key finds it in one step. Its number and the
// tag of the sender are all that is read.
const firstEntry = async (pool: Pool, event: string): Promise<{ seq: string; address_tag: unknown } | undefined> => {
  const { rows } = await pool.query<{ seq: string; address_tag: unknown }>(
    `SELECT seq, nutzlast->'observed'->>'address_tag' AS address_tag FROM public.ledger_entry WHERE ereignis = $1`, [event]);
  return rows[0];
};

let preEmptions = 0;
// A repeat is the client sending a report again because the answer was lost. The same report from another address
// can be that, or somebody acting as the device before it could: the entry in the chain counts all the same, and the
// operator gets a warning with a fixed identifier and the number of that entry (decision 43). A mark, not a proof.
const warned = (seq: string): void => {
  preEmptions += 1;
  console.warn(`possible_pre_emption: audit report received again from another address, entry ${seq} in the chain counts (${preEmptions} so far)`);
};

// Every report of a session goes into the chain, with the device's part and the server's part. Only for a device
// an admin has assigned: who knows ID and UUID can register a device, and nothing of it may reach the chain before
// it is the device it says it is (design, section 9).
function audit<T extends Report>(
  schema: DeviceEndpoint<T>['schema'],
  type: 'connection' | 'file' | 'alarm',
  // The device's part of the payload. The context is given for the tag of the peer address a report names.
  reported: (report: T, context: DeviceContext) => Reported,
): DeviceEndpoint<T> {
  return {
    schema,
    async handle(report, context: DeviceContext) {
      // The row follows the chain here as it does for the heartbeat: the entry of an address change stands first,
      // the tag of the row after it (wave 6, E6). A device that is not active gets no entry, so its row keeps the
      // tag and the change waits; an append the chain does not take leaves the tag as well.
      const device = await ensureDevice(context, report, {}, { deferTag: true });
      if (device.state !== 'active') return skipped(device.state);
      // One reading of the clock per report: it stands in the payload and, without a nonce, in the key as well.
      const receivedAt = new Date().toISOString();
      const event = eventKey(type, report, receivedAt);
      const payload = {
        type, event, reported: only(reported(report, context)), observed: observed(device, context.zone, context.addressTag, receivedAt),
      };
      // The budget of the process only when it really comes to an append.
      await context.admitAppend();
      // The tag of the row after an entry of this report stands in the chain.
      const follow = (tag: string) => context.prisma.device.update({ where: { id: device.id }, data: { address_tag_last: tag } });
      try {
        await appendLedger(context.pool, { kind: 'SESSION', payload }, context.anchors);
      } catch (error) {
        if (isRepeat(error)) {
          // The repeat is counted. Did it come from another address than the entry? Then it is warned about as well.
          const first = await firstEntry(context.pool, event);
          if (first && first.address_tag !== context.addressTag) warned(first.seq);
          // The entry counts, so the row follows it with the tag the entry carries: an attempt that ended between
          // its append and its row would leave the row behind.
          if (typeof first?.address_tag === 'string' && first.address_tag !== device.address_tag_last) await follow(first.address_tag);
          return repeated();
        }
        // Whatever failed, the chain did not take the report: the request layer answers 503 and the client repeats it.
        throw new AppendFailed(error);
      }
      if (device.addressChanged) await follow(context.addressTag);
      if (!report.nonce) noNonce();
      return stored();
    },
  };
}

export const heartbeat: DeviceEndpoint<Heartbeat> = {
  schema: heartbeatSchema,
  async handle(report, context) {
    const device = await ensureDevice(
      context,
      report,
      { lastSeenAt: new Date(), clientVersion: report.ver },
      // The row follows the chain: the entry of an address change stands first, the tag of the row after it.
      { deferTag: true },
    );
    if (device.addressChanged && device.state === 'active') {
      // One reading of the clock per report, as the audit endpoints do: it stands in the payload.
      const receivedAt = new Date().toISOString();
      // The hour in UTC caps the entries of a flickering address at one per hour; the unique index on the
      // event key (ledger_entry_ereignis_once) carries the cap. The identity triple in the key is the one
      // the readers of the metric look for (reported.id, reported.uuid, observed.zone).
      const event = `address_changed:${device.rustdesk_id}:${device.device_uuid}:${device.zone}:${receivedAt.slice(0, 13)}`;
      const payload = {
        type: 'heartbeat',
        event,
        reported: { id: device.rustdesk_id, uuid: device.device_uuid },
        observed: observed(device, context.zone, context.addressTag, receivedAt),
      };
      // Cheap before expensive: the index answers the hour cap without an append.
      const first = await firstEntry(context.pool, event);
      if (!first) {
        await context.admitAppend();
        try {
          await appendLedger(context.pool, { kind: 'SESSION', payload }, context.anchors);
        } catch (error) {
          if (!isRepeat(error)) {
            // The chain took nothing: the row keeps its old tag, the metric stays empty, and the next
            // heartbeat reports the change again. The client still waits for nothing.
            return Response.json({});
          }
          // The concurrent heartbeat of the same change won the race: its entry counts for this one too.
        }
        // The entry of this change stands: the row may follow it with the tag this heartbeat saw.
        await context.prisma.device.update({
          where: { id: device.id },
          data: { address_tag_last: context.addressTag },
        });
      }
    }
    // An object without sysinfo, disconnect, strategy and modified_at changes nothing at the device.
    return Response.json({});
  },
};

export const inventory: DeviceEndpoint<Sysinfo> = {
  schema: sysinfoSchema,
  async handle(report, context) {
    // The inventory writes no entry, so it leaves the change of the address to the reports that write one: a tag
    // it took would keep the next heartbeat from reporting the change.
    const device = await ensureDevice(context, report, {}, { deferTag: true });
    await saveInventory(context.prisma, device.id, report);
    // The client marks the upload as done only for exactly this text (src/hbbs_http/sync.rs, tag 1.5.3).
    return new Response('SYSINFO_UPDATED', { status: 200, headers: { 'content-type': 'text/plain' } });
  },
};

// The address of the other side stands as peer_tag where the device sent ip. conn_audit_ref is kept only as an
// identifier (messages.ts, identifier): the schema has left out anything else, and the report passed all the same.
// The report after a successful login carries no action: its codes say how the session was authorised, and peer_id
// is the ID of the controller (the schema has left out its name).
export const connection = audit<ConnectionReport>(connectionSchema, 'connection', (report, context) => ({
  id: report.id, uuid: report.uuid, conn_id: report.conn_id, session_id: report.session_id,
  nonce: report.nonce, action: report.action, type: report.type, primary_auth: report.primary_auth,
  two_factor: report.two_factor, peer_id: report.peer, peer_tag: peerTag(report, context), conn_audit_ref: report.conn_audit_ref,
}));

// Paths and names of files stay out of the append-only ledger (design, section 6): only the count is kept.
export const file = audit<FileReport>(fileSchema, 'file', (report) => ({
  id: report.id, uuid: report.uuid, conn_id: report.conn_id, nonce: report.nonce, peer_id: report.peer_id,
  type: report.type, is_file: report.is_file, anzahl_dateien: fileCount(report.info),
}));

// The info of an alarm report is free text of the client. It stays out of the chain for the same reason as a path.
export const alarm = audit<AlarmReport>(alarmSchema, 'alarm', (report) => ({
  id: report.id, uuid: report.uuid, conn_id: report.conn_id, nonce: report.nonce, typ: report.typ, conn_audit_ref: report.conn_audit_ref,
}));
