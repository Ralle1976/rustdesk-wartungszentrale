import type { ZodType } from 'zod';
import { isIP } from 'node:net';
import type { Pool } from 'pg';
import type { PrismaClient } from '../../generated/prisma/client';
import { addressTag } from '../../lib/addressTag';
import { canonicalAddress } from '../../lib/canonicalAddress';
import { describeFailure } from '../../lib/failure';
import type { Zone } from '../../lib/zones';
import type { AnchorSource } from '../ledger/ledger';
import { alarmLine, alarmOf } from '../ledger/alarms';
import { RateLimited, RateLimits } from './limit';
import { DEVICE_UUID, RUSTDESK_ID, parseDeviceJson } from './messages';
import type { DeviceContext } from './store';

// 64 KB: a device message is a few hundred bytes, anything larger is not one.
export const MAX_BODY_BYTES = 64 * 1024;

// How long a caller should wait before it tries again. The client repeats a report after 10 and 30 seconds on a 5xx answer.
export const RETRY_AFTER_SECONDS = 10;

export type DeviceEndpoint<T> = {
  schema: ZodType<T>;
  handle(report: T, context: DeviceContext): Promise<Response>;
};

// What the device interface needs. One set for the whole process (api.ts), a fresh one in every test.
export type DeviceDeps = {
  limits: RateLimits;
  zoneHosts: ReadonlyMap<string, Zone>;
  // The key of the address tags (ADDRESS_TAG_KEY).
  addressTagKey: string;
  pool: Pool;
  prisma: PrismaClient;
  anchors: AnchorSource;
};

export const jsonError = (status: number, message: string, headers?: Record<string, string>): Response =>
  Response.json({ error: message }, { status, headers });

// A refusal that names what is wrong with the message and nothing of the message itself.
export class MessageError extends Error {}

// The chain could not be appended to. The endpoint throws it for every failure of the append, and the request
// layer answers 503.
export class AppendFailed extends Error {
  constructor(readonly cause: unknown) {
    super('ledger append failed');
    this.name = 'AppendFailed';
  }
}

// Behind Traefik the host name is the router that let the request through, so it stands for one zone.
// Only the host header counts: X-Forwarded-Host is a header a caller sends along. Task 8b proves it on the rolled-out console.
export function zoneFor(zoneHosts: ReadonlyMap<string, Zone>, host: string | null): Zone | null {
  // Lower case and without a port. Literal IPv6 addresses are not used as host names here.
  const name = host?.split(',')[0].trim().toLowerCase().replace(/:\d+$/, '');
  return name ? zoneHosts.get(name) ?? null : null;
}

// A resolved address is at most this long: an IPv6 address needs 39 characters at most.
const MAX_ADDRESS_CHARS = 64;

// Traefik removes the headers a caller sends along and sets both from the socket it accepted
// (pkg/middlewares/forwardedheaders/forwarded_header.go, v3.8.0). x-real-ip is one plain value.
// What is resolved has the form of an address, or it is unknown: a header a caller forged and Traefik passed on
// makes neither a limiter key nor an address tag of its own, but one budget with every other such request.
// In one spelling (canonicalAddress), so that one address is one key and one tag, whatever way it was written.
export function clientAddress(request: Request): string {
  const candidate = request.headers.get('x-real-ip')?.trim()
    || request.headers.get('x-forwarded-for')?.split(',')[0].trim()
    || '';
  return candidate.length <= MAX_ADDRESS_CHARS && isIP(candidate) !== 0 ? canonicalAddress(candidate) : 'unknown';
}

// null when the body is larger than allowed. The stream is stopped at the limit and never read into memory as a whole.
export async function readLimitedBody(request: Request): Promise<string | null> {
  if (Number(request.headers.get('content-length')) > MAX_BODY_BYTES) return null;
  const reader = request.body?.getReader();
  if (!reader) return '';
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BODY_BYTES) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString('utf8');
}

// The JSON object of a device message. Numbers are already their source text.
export function parseMessage(text: string): Record<string, unknown> {
  let message: unknown;
  try {
    message = parseDeviceJson(text);
  } catch {
    throw new MessageError('body is not JSON');
  }
  if (typeof message !== 'object' || message === null || Array.isArray(message)) throw new MessageError('body is not an object');
  const { id, uuid } = message as Record<string, unknown>;
  if (typeof id !== 'string' || id === '') throw new MessageError('missing id');
  if (typeof uuid !== 'string' || uuid === '') throw new MessageError('missing uuid');
  // Before anything makes a limiter key of them: a long id would be a long key for the life of the window, and no
  // other character than these belongs to the identity of a device.
  if (!RUSTDESK_ID.test(id)) throw new MessageError('invalid id');
  if (!DEVICE_UUID.test(uuid)) throw new MessageError('invalid uuid');
  return message as Record<string, unknown>;
}

const mediaType = (request: Request): string =>
  request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() ?? '';

const limited = (error: unknown): Response | null =>
  error instanceof RateLimited ? jsonError(429, 'rate limited', { 'Retry-After': String(error.retryAfterSeconds) }) : null;

// Reads the request up to the endpoint and answers every refusal itself. The endpoint gets a message
// that is small, JSON, of a device and complete enough to be a device message, and never sees the request.
export function createDeviceHandler(deps: DeviceDeps) {
  return async function handleDevice<T>(request: Request, endpoint: DeviceEndpoint<T>): Promise<Response> {
    const zone = zoneFor(deps.zoneHosts, request.headers.get('host'));
    if (!zone) return jsonError(404, 'unknown zone');
    try {
      const address = clientAddress(request);
      // First, and for every request: a request refused right after has cost its point all the same.
      await deps.limits.admitAddress(address);
      // A browser sends this content type only after a preliminary request, and that gets no answer here:
      // no web page can make its visitors post to the device interface.
      if (mediaType(request) !== 'application/json') return jsonError(415, 'expected application/json');
      const text = await readLimitedBody(request);
      if (text === null) return jsonError(413, 'body too large');
      const message = parseMessage(text);
      const parsed = endpoint.schema.safeParse(message);
      if (!parsed.success) return jsonError(400, 'invalid message');
      const id = message.id as string;
      const uuid = message.uuid as string;
      // After the schema check: a request that fails it does not touch the budget of the device it names.
      await deps.limits.admitDevice(zone, id, uuid);
      const context: DeviceContext = {
        zone,
        addressTag: addressTag(deps.addressTagKey, address),
        // For the tag of an address a report names (the peer of a connection): the same key and the same spelling
        // as the tag of the sender, so that the two can be compared.
        tagOf: (addressOfPeer: string) => addressTag(deps.addressTagKey, canonicalAddress(addressOfPeer)),
        pool: deps.pool,
        prisma: deps.prisma,
        anchors: deps.anchors,
        admitRegistration: () => deps.limits.admitRegistration(address),
        // The device is known here: the endpoint asks for its budget for appends and then for the one of the process.
        admitAppend: () => deps.limits.admitAppend(zone, id, uuid),
      };
      return await endpoint.handle(parsed.data, context);
    } catch (error) {
      const cause = error instanceof AppendFailed ? error.cause : error;
      const refusal = limited(error) ?? limited(cause);
      if (refusal) return refusal;
      // The four states of the ledger in which nothing is appended are alarms (alarms.ts), whether wrapped or not:
      // the operator gets the code. Every other failure gets its name and code only, because a database error can quote
      // what a device sent.
      const alarm = alarmOf(cause);
      if (alarm) {
        console.error(alarmLine(alarm));
        return jsonError(503, 'ledger unavailable', { 'Retry-After': String(RETRY_AFTER_SECONDS) });
      }
      if (error instanceof AppendFailed) {
        console.error(`ledger append failed: ${describeFailure(error.cause)}`);
        // The client repeats on 503; for a report with a nonce, the event key keeps the repeat from a second entry (task 5).
        return jsonError(503, 'ledger unavailable', { 'Retry-After': String(RETRY_AFTER_SECONDS) });
      }
      if (error instanceof MessageError) return jsonError(400, error.message);
      // The cause goes to the operator, by name and code. The device gets a fixed answer, never a detail.
      console.error(`device endpoint failed: ${describeFailure(error)}`);
      return jsonError(500, 'internal error');
    }
  };
}

// For the rollout (task 8b): what the console sees of the sender of this request. Nothing of it is stored.
// Behind the zone check and the limit per address of the device endpoints, on purpose: a host without a zone gets
// their 404, and the route is no way around the budget of an address.
export async function originResponse(
  request: Request,
  deps: Pick<DeviceDeps, 'limits' | 'zoneHosts' | 'addressTagKey'>,
): Promise<Response> {
  const zone = zoneFor(deps.zoneHosts, request.headers.get('host'));
  if (!zone) return jsonError(404, 'unknown zone');
  const address = clientAddress(request);
  try {
    // Counts every request, like on the device endpoints.
    await deps.limits.admitAddress(address);
  } catch (error) {
    const refusal = limited(error);
    if (refusal) return refusal;
    throw error;
  }
  return Response.json({ zone, address, address_tag: addressTag(deps.addressTagKey, address) });
}
