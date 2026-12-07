import { z } from 'zod';

// Numbers become their source text. RustDesk sends a session_id beyond what a JavaScript number can carry
// (1843028301122343700 in the stage 1 samples); parsed as a number, other digits would end up in the ledger.
type Reviver = (key: string, value: unknown, context?: { source?: string }) => unknown;

export function parseDeviceJson(text: string): unknown {
  const reviver: Reviver = (_key, value, context) => {
    if (typeof value !== 'number') return value;
    // Without the source text there is no way to keep the digits: refuse instead of keeping other ones.
    if (typeof context?.source !== 'string') throw new SyntaxError('this runtime gives no source text for a JSON number');
    return context.source;
  };
  // The declaration of JSON.parse in TypeScript 5.9 does not know the third argument the runtime passes.
  return (JSON.parse as unknown as (text: string, reviver: Reviver) => unknown)(text, reviver);
}

// The form of the two identity fields, the same as the CHECK rules of the migration 20261125130000_devices:
// 1 to 20 digits, and 1 to 200 characters of the Base64 alphabet. parseMessage checks both before any limiter
// makes a key of them.
export const RUSTDESK_ID = /^[0-9]{1,20}$/;
export const DEVICE_UUID = /^[A-Za-z0-9+/=]{1,200}$/;

// A field the client may leave out or send empty: a Windows PC reports no user before the login.
const optional = (max: number) => z.string().max(max).optional();
const identity = { id: z.string().regex(RUSTDESK_ID), uuid: z.string().regex(DEVICE_UUID) };

// What reaches the chain has the form the client 1.5.3 sends (src/server/connection.rs): a number is digits, the
// nonce is a UUID, a type is a small code. A report that breaks this is refused: its sender is not that client.
const NUMBER = /^[0-9]{1,20}$/;
const NONCE = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
const CODE = /^[0-9]{1,3}$/;
const number = () => z.string().regex(NUMBER).optional();
const nonce = () => z.string().regex(NONCE).optional();
const code = () => z.string().regex(CODE).optional();

// Fields that name the other side come from that side: a wrong form is left out and the report is stored all the
// same. peer_id is the ID the controller gave (digits, or an address with dots and colons). The reference of an audit
// would be free text in a chain that cannot be deleted, so only an identifier is kept (decision 39): one to 64
// characters out of letters, digits and . _ : - . No length limit stands at these fields: a report never fails for
// a field that is not stored anyway.
const PEER_ID = /^[0-9.:]{1,64}$/;
const AUDIT_REF = /^[A-Za-z0-9._:-]{1,64}$/;
const identifier = (form: RegExp) =>
  z.unknown().optional().transform((value: unknown) => (typeof value === 'string' && form.test(value) ? value : undefined));

// Only known fields are kept. Anything else a client may send, options included, is dropped here and never stored.
// id and uuid are the only fields a message must have; a report that lacks another field is still evidence.
export const heartbeatSchema = z.object({ ...identity, ver: optional(32) });
export const sysinfoSchema = z.object({
  ...identity, hostname: optional(255), os: optional(500), cpu: optional(500), memory: optional(100), username: optional(255),
});
// The report after a successful login carries no action: it says how the session was authorised. In client 1.5.3
// type is 0..4 (0 remote, 1 file transfer, 2 port forward, 3 view camera, 4 terminal), primary_auth 1..4 (1 click,
// 2 temporary password, 3 permanent password, 4 switch sides), two_factor 1..2 (1 TOTP, 2 trusted device). Kept as
// small digit codes so new session kinds are never lost.

// ip is the address of the other side as the device names it. It is checked here like every field and never stored:
// the endpoint puts its tag in the chain (peer_tag, endpoints.ts).
export const connectionSchema = z.object({
  ...identity,
  conn_id: number(), session_id: number(), nonce: nonce(),
  // new when a connection knocks, close when it ends.
  action: z.enum(['new', 'close']).optional(),
  type: code(), primary_auth: code(), two_factor: code(),
  ip: optional(64),
  // The controller as the device names it: the pair [ID, name]. The name is text of the other side and never
  // stored; the ID is kept when it has the form of an ID.
  peer: z.unknown().optional().transform((value: unknown) =>
    Array.isArray(value) && typeof value[0] === 'string' && PEER_ID.test(value[0]) ? value[0] : undefined),
  conn_audit_ref: identifier(AUDIT_REF),
});
// The file report also carries the path and, inside info, the names of the files. They stay out of the
// append-only ledger (design, section 6): only the count is taken from info (fileCount).
export const fileSchema = z.object({
  ...identity, conn_id: number(), nonce: nonce(), peer_id: identifier(PEER_ID), type: code(),
  is_file: z.boolean().optional(), info: optional(16384),
});
// The info of an alarm report is free text of the client. It is checked here like every field and never stored.
export const alarmSchema = z.object({
  ...identity, conn_id: number(), nonce: nonce(), typ: code(), info: optional(8192),
  conn_audit_ref: identifier(AUDIT_REF),
});

export type Heartbeat = z.infer<typeof heartbeatSchema>;
export type Sysinfo = z.infer<typeof sysinfoSchema>;
export type ConnectionReport = z.infer<typeof connectionSchema>;
export type FileReport = z.infer<typeof fileSchema>;
export type AlarmReport = z.infer<typeof alarmSchema>;

// The number of files of a file report, as text like everything else the device sent. The count reaches the chain
// and num is text of the device: only digits are taken, so that nothing else goes in under this name.
export function fileCount(info: string | undefined): string | undefined {
  if (info === undefined) return undefined;
  let parsed: unknown;
  try {
    parsed = parseDeviceJson(info);
  } catch {
    return undefined;
  }
  const num = typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, unknown>).num : undefined;
  return typeof num === 'string' && /^[0-9]{1,9}$/.test(num) ? num : undefined;
}
