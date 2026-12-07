import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { request } from 'node:http';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import type { Browser, BrowserContext, CDPSession, Page } from '@playwright/test';
import { Client } from 'pg';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
// Two servers of one production build on one database: the rule of the hardware key on, and off.
export const WITH_RULE = 'http://localhost:3100';
export const WITHOUT_RULE = 'http://localhost:3101';
export const DEVICE_HOST = 'wartung-dev-kunden.test';
export const OWNER_NAME = 'Eigentümerin';
export const WORD = /[0-9a-f]{5}(-[0-9a-f]{5}){3}/;
export const CODE = /^[0-9a-f]{8}(-[0-9a-f]{8}){3}$/;

// The gateway of the run: the door the frames of the desk go out through. The global setup starts it and the
// console gets its address.
export const GATEWAY_PORT = 3110;
export const GATEWAY_URL = `ws://127.0.0.1:${GATEWAY_PORT}`;

// The frames the gateway took, read back from the outside.
export async function readFrames(): Promise<string[]> {
  const answer = await fetch(`http://127.0.0.1:${GATEWAY_PORT}/`);
  const body = (await answer.json()) as { frames: string[] };
  return body.frames;
}

// A value the global setup handed over. It lives in the environment, never in a file: it names the throwaway database with its password.
const needed = (name: string): string => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is missing: the global setup did not run`);
  return value;
};

async function connected(url: string): Promise<Client> {
  const client = new Client({ connectionString: url });
  await client.connect();
  return client;
}

// The database of the run, signed in as the application: for the times a test moves on purpose.
export async function asApp<T>(run: (client: Client) => Promise<T>): Promise<T> {
  const client = await connected(needed('E2E_APP_URL'));
  try {
    return await run(client);
  } finally {
    await client.end();
  }
}

// The database of the run, signed in as the owner of the tables: for the one test that damages the chain on purpose.
export async function asOwner<T>(run: (client: Client) => Promise<T>): Promise<T> {
  const client = await connected(needed('E2E_OWNER_URL'));
  try {
    return await run(client);
  } finally {
    await client.end();
  }
}

export type Answer = { status: number; headers: Record<string, string | string[] | undefined>; body: string };

// A request with exactly the headers given: no Origin and no cookie unless they are given.
export function raw(port: number, method: string, path: string, headers: Record<string, string> = {}, body = ''): Promise<Answer> {
  return new Promise((resolve, reject) => {
    const call = request(
      { host: '127.0.0.1', port, method, path, headers: { 'content-length': String(Buffer.byteLength(body)), ...headers } },
      (answer) => {
        const chunks: Buffer[] = [];
        answer.on('data', (chunk: Buffer) => chunks.push(chunk));
        answer.on('end', () => resolve({ status: answer.statusCode ?? 0, headers: answer.headers, body: Buffer.concat(chunks).toString('utf8') }));
      },
    );
    call.on('error', reject);
    call.end(body);
  });
}

// A message as the RustDesk client sends it to the device interface of stage 2B: JSON, without a login, to the host
// of a zone, from the address Traefik would report.
export const deviceMessage = (path: string, message: unknown, address = '203.0.113.10'): Promise<Answer> =>
  raw(3100, 'POST', path, { host: DEVICE_HOST, 'content-type': 'application/json', 'x-real-ip': address }, JSON.stringify(message));

// The command line, through tsx as npm runs it, signed in as the application.
export async function cli(...args: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  try {
    const { stdout, stderr } = await promisify(execFile)(
      process.execPath,
      [join(ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs'), 'src/cli/main.ts', ...args],
      { cwd: ROOT, env: { ...process.env, APP_DATABASE_URL: needed('E2E_APP_URL'), ANCHOR_FILE: needed('E2E_ANCHOR_FILE') }, windowsHide: true },
    );
    return { code: 0, stdout, stderr };
  } catch (error) {
    const failed = error as { code: number; stdout: string; stderr: string };
    return { code: failed.code, stdout: failed.stdout, stderr: failed.stderr };
  }
}

// The word of an invitation that the owner issues to a new person.
export async function invitation(name: string, role: 'admin' | 'technician' | 'observer'): Promise<string> {
  const invited = await cli('person', 'add', name, role, '--by', OWNER_NAME);
  const word = WORD.exec(invited.stdout)?.[0];
  if (invited.code !== 0 || !word) throw new Error(`no word for ${name}: ${invited.stderr}`);
  return word;
}

// The first owner of the database of the run, made over the setup page as a person would make it: nobody invites
// without an owner. A spec that invites a person calls this first; where an owner is, it does nothing.
export async function ensureOwner(browser: Browser): Promise<void> {
  const { rows } = await asApp((client) => client.query("SELECT 1 FROM person WHERE role = 'owner'"));
  if (rows.length > 0) return;
  const boot = await cli('person', 'bootstrap', '--name', OWNER_NAME);
  const word = WORD.exec(boot.stdout)?.[0];
  if (boot.code !== 0 || !word) throw new Error(`no owner bootstrap word: ${boot.stderr}`);
  const context = await newContext(browser);
  const page = await context.newPage();
  await page.goto(`${WITH_RULE}/einrichtung`);
  await plugInKey(page);
  await page.getByLabel('Einrichtungswort').fill(word);
  await page.getByRole('button', { name: 'Passkey anlegen' }).click();
  await page.getByRole('link', { name: 'Weiter zu den Geräten' }).click();
  await page.waitForURL('**/geraete');
  await context.close();
}

let addresses = 0;

// A browser context with an address of its own. The limits of the console count per address, and behind no proxy
// every request would share one. Traefik sets x-real-ip from the socket; here the header stands in for it.
export async function newContext(browser: Browser): Promise<BrowserContext> {
  addresses += 1;
  return browser.newContext({ extraHTTPHeaders: { 'x-real-ip': `198.51.100.${addresses}` } });
}

export type HardwareKey = { cdp: CDPSession; authenticatorId: string };

// A cross-platform virtual authenticator over the DevTools protocol of Chromium: a security key on USB with a
// resident key and user verification. Playwright's own authenticator cannot stand in for it: it always behaves as
// the platform device (stack facts, section 8). The parameters are plain objects: the protocol types of Playwright
// can lag behind the protocol.
export async function plugInKey(page: Page, options: Record<string, unknown> = {}): Promise<HardwareKey> {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  const send = cdp.send.bind(cdp) as (method: string, params: unknown) => Promise<{ authenticatorId: string }>;
  const { authenticatorId } = await send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2', transport: 'usb', hasResidentKey: true, hasUserVerification: true, isUserVerified: true,
      automaticPresenceSimulation: true, ...options,
    },
  });
  return { cdp, authenticatorId };
}

// A key whose passkeys count as synchronising (the flags for backup eligibility and backup state are set): what a
// password manager or a phone gives. Only a recent Chromium knows the two options.
export const plugInSyncingKey = (page: Page): Promise<HardwareKey> =>
  plugInKey(page, { transport: 'cable', defaultBackupEligibility: true, defaultBackupState: true });

// Registers a key on the setup page of the server with the rule, with a word.
export async function registerWithWord(page: Page, word: string): Promise<void> {
  await page.goto(`${WITH_RULE}/einrichtung`);
  await page.getByLabel('Einrichtungswort').fill(word);
  await page.getByRole('button', { name: 'Passkey anlegen' }).click();
  await page.waitForURL('**/geraete');
}

// Signs in on the server given.
export async function signIn(page: Page, base = WITH_RULE): Promise<void> {
  await page.goto(`${base}/anmeldung`);
  await page.getByRole('button', { name: 'Mit Passkey anmelden' }).click();
  await page.waitForURL('**/geraete');
}

// The log of a server of the run: the warning lines of the application.
export async function logOf(port: number): Promise<string> {
  return readFile(join(needed('E2E_LOG_DIR'), `server-${port}.log`), 'utf8');
}
