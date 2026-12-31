import { RateLimited } from '../devices/limit';
import { readLimitedBody } from '../devices/request';
import { describeFailure } from '../../lib/failure';
import { context, type Context } from './context';

// A refusal the person reads as it is: a fixed German text, never a detail of the cause.
export class Refused extends Error {
  constructor(message: string, readonly status = 400, readonly code: string | null = null) {
    super(message);
    this.name = 'Refused';
  }
}

// The texts of the refusals, the same for every route.
export const SIGN_IN_FAILED = 'Die Anmeldung ist fehlgeschlagen. Bitte erneut versuchen.';
export const REGISTRATION_FAILED = 'Der Passkey konnte nicht angelegt werden. Bitte erneut versuchen.';
export const HARDWARE_KEY_NEEDED = 'Für Eigentümer und Admins ist ein Hardware-Schlüssel nötig, der sich nicht synchronisiert.';
export const WORD_UNUSABLE = 'Dieses Wort ist unbekannt, schon benutzt oder abgelaufen.';
export const CODE_UNUSABLE = 'Dieser Wiederherstellungscode ist unbekannt, schon benutzt oder abgelaufen.';
export const RECOVERY_DISABLED = 'Die Web-Wiederherstellung ist auf diesem Server deaktiviert.';
export const FLOW_EXPIRED = 'Der Ablauf ist abgelaufen. Bitte erneut beginnen.';
export const NOT_SIGNED_IN = 'Nicht angemeldet. Bitte erneut anmelden.';
export const NEEDS_CONFIRMATION = 'Bitte zuerst den Passkey benutzen: Erneut bestätigen.';
// The code tells the page to confirm first and to repeat the action afterwards.
export const CONFIRMATION_REQUIRED = 'confirmation_required';
const NOT_NOW = 'Das hat nicht geklappt. Bitte später erneut versuchen.';

const failed = (error: unknown): Response => {
  // Name and code only: the message of an error can quote what a browser sent.
  console.error(`console route failed: ${describeFailure(error)}`);
  return Response.json({ error: NOT_NOW }, { status: 503, headers: { 'Retry-After': '10', 'cache-control': 'no-store' } });
};

// Every route of the console that answers JSON goes through here: the set of the process, and the same answers for a
// refusal, for a limit and for a failure. These routes never redirect. ready makes the set; a test hands in another.
export async function handle(
  request: Request,
  run: (ctx: Context) => Promise<Response>,
  ready: () => Promise<Context> = context,
): Promise<Response> {
  let ctx: Context;
  try {
    ctx = await ready();
  } catch (error) {
    return failed(error);
  }
  try {
    return await run(ctx);
  } catch (error) {
    // Every answer of this wrapper is dynamic: a refusal, a limit and a failure alike must never be cached.
    if (error instanceof RateLimited) {
      return Response.json(
        { error: 'Zu viele Versuche. Bitte später erneut versuchen.' },
        { status: 429, headers: { 'Retry-After': String(error.retryAfterSeconds), 'cache-control': 'no-store' } },
      );
    }
    if (error instanceof Refused) {
      return Response.json(
        error.code === null ? { error: error.message } : { error: error.message, code: error.code },
        { status: error.status, headers: { 'cache-control': 'no-store' } },
      );
    }
    return failed(error);
  }
}

// The JSON object of a request, at most as large as a device message. Anything else is refused before a route reads it.
export async function readJson(request: Request): Promise<Record<string, unknown>> {
  const text = await readLimitedBody(request);
  if (text === null) throw new Refused('Die Anfrage ist zu groß.', 413);
  let value: unknown = null;
  try {
    value = JSON.parse(text);
  } catch {
    // No JSON: refused like an empty body.
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Refused('Die Anfrage war unvollständig.');
  return value as Record<string, unknown>;
}

// A text field of a JSON body: not empty, not longer than allowed.
export function textField(body: Record<string, unknown>, name: string, max = 200): string {
  const value = body[name];
  if (typeof value !== 'string' || value.trim() === '' || value.length > max) throw new Refused('Die Anfrage war unvollständig.');
  return value;
}
