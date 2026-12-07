import { afterEach, describe, expect, it, vi } from 'vitest';
import { readConsole } from '../../lib/origin';
import { Challenges } from './challenges';
import type { Context } from './context';
import { envelope, takeFlow } from './flow';
import { LoginLimits } from './limits';
import { FLOW_EXPIRED, Refused, handle, readJson, textField } from './route';
import { beginSignIn } from './sign-in';
import { FLOW_COOKIE, cookieHeader } from './sessions';

const TARGET = 'http://localhost:3100/anmeldung/verify';

// A request of a browser to a route of the console: a JSON object and, if given, the cookie of a flow.
const call = (body: unknown, cookie?: string): Request =>
  new Request(TARGET, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });

// The cookie of a flow as the browser sends it back: name and value, without the attributes.
const cookieOf = (id: string): string => cookieHeader(FLOW_COOKIE, id, 300).split(';')[0];

// The set of a process without database, with a limit of one sign-in call: what the routes of the flows read.
const bare = async (): Promise<Context> => ({
  challenges: new Challenges(),
  limits: new LoginLimits({ login: { points: 1, duration: 600 } }),
  console: readConsole({ CONSOLE_ORIGIN: 'https://wartung.example.cloud' }),
}) as unknown as Context;

// A sign-in through its route, each call with a request of its own: the limit counts the address, not the request.
const signIn = (ctx: Context): Promise<Response> => beginSignIn(call({}), ctx);

describe('flows', () => {
  afterEach(() => vi.restoreAllMocks());

  it('takeFlow_handsOutTheFlowOnceAndOnlyForItsKind', async () => {
    const ctx = await bare();
    const flow = ctx.challenges.put({ kind: 'login', personId: null, invitationId: null, recoveryCodeId: null }, 'herausforderung');
    expect(takeFlow(call({}, cookieOf(flow.id)), ctx, ['login']).challenge).toBe('herausforderung');
    // The challenge is spent: a second request with the same cookie finds nothing.
    expect(() => takeFlow(call({}, cookieOf(flow.id)), ctx, ['login'])).toThrow(FLOW_EXPIRED);
    // A flow of another kind does not fit a route that expects a sign-in, and a request without the cookie has no flow.
    const other = ctx.challenges.put({ kind: 'confirm', personId: 'p', invitationId: null, recoveryCodeId: null }, 'x');
    expect(() => takeFlow(call({}, cookieOf(other.id)), ctx, ['login'])).toThrow(FLOW_EXPIRED);
    expect(() => takeFlow(call({}), ctx, ['login'])).toThrow(Refused);
    expect(() => takeFlow(call({}, 'unsinn'), ctx, ['login'])).toThrow(Refused);
  });

  it('envelope_keepsTheIdAndTheResponseAndRefusesWhatIsNoAnswer', () => {
    expect(envelope({ id: 'a2V5', response: { clientDataJSON: 'eA' } })).toEqual({ id: 'a2V5', response: { clientDataJSON: 'eA' } });
    for (const body of [{}, { id: '', response: {} }, { id: 'a2V5' }, { id: 'a2V5', response: null }, { id: 'x'.repeat(1025), response: {} }]) {
      expect(() => envelope(body)).toThrow(Refused);
    }
  });

  it('readJson_andTextField_refuseWhatIsNoObjectOrNoField', async () => {
    expect(await readJson(call({ wort: 'abc' }))).toEqual({ wort: 'abc' });
    expect(textField({ wort: 'abc' }, 'wort')).toBe('abc');
    for (const body of ['[]', 'null', 'Text', '']) {
      await expect(readJson(call(body))).rejects.toThrow(Refused);
    }
    for (const body of [{}, { wort: '' }, { wort: ' ' }, { wort: 5 }, { wort: 'x'.repeat(201) }]) {
      expect(() => textField(body, 'wort')).toThrow(Refused);
    }
  });

  it('handle_answersARefusalAsJsonWithItsStatusAndItsCode', async () => {
    const refused = await handle(call({}), async () => { throw new Refused('So nicht.', 403, 'confirmation_required'); }, bare);
    expect([refused.status, await refused.json()]).toEqual([403, { error: 'So nicht.', code: 'confirmation_required' }]);
    const plain = await handle(call({}), async () => { throw new Refused('Unbekannt.'); }, bare);
    expect([plain.status, await plain.json()]).toEqual([400, { error: 'Unbekannt.' }]);
  });

  it('handle_answers429WithRetryAfterAboveTheLimit', async () => {
    const ctx = await bare();
    const ready = async () => ctx;
    const first = await handle(call({}), signIn, ready);
    expect(first.status).toBe(200);
    expect(first.headers.get('set-cookie')).toMatch(/^__Host-wartung-ablauf=[0-9a-f]{32}; Path=\/; Max-Age=300; Secure; HttpOnly; SameSite=Strict$/);
    // The limit of this set is one sign-in call: the second is refused, with the time to wait.
    const second = await handle(call({}), signIn, ready);
    expect(second.status).toBe(429);
    expect(Number(second.headers.get('retry-after'))).toBeGreaterThan(0);
    expect(await second.json()).toEqual({ error: 'Zu viele Versuche. Bitte später erneut versuchen.' });
  });

  it('handle_answers503AndNamesOnlyTheKindOfAFailure', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const failed = await handle(call({}), async () => { throw new Error('could not read file "geheim"'); }, bare);
    expect([failed.status, failed.headers.get('retry-after'), await failed.json()]).toEqual([503, '10', { error: 'Das hat nicht geklappt. Bitte später erneut versuchen.' }]);
    // The message of an error can name a file or quote what was sent: it reaches neither the answer nor the log.
    expect(String(log.mock.calls.flat().join(' '))).toBe('console route failed: Error');
    // A set that cannot be made answers the same way.
    const none = await handle(call({}), signIn, async () => { throw new Error('keine Adresse'); });
    expect(none.status).toBe(503);
  });
});
