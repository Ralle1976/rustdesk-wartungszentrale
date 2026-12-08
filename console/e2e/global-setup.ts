import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createWriteStream, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { startTestDb } from '../tests/db/testdb';
import { startGateway, type Gateway } from './gateway';
import { GATEWAY_PORT } from './harness';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const PORTS = [3100, 3101];

// Waits until the console answers on a port.
async function answers(port: number): Promise<void> {
  const until = Date.now() + 90_000;
  for (;;) {
    try {
      if ((await fetch(`http://localhost:${port}/anmeldung`)).status === 200) return;
    } catch {
      // Not up yet.
    }
    if (Date.now() > until) throw new Error(`the console did not answer on port ${port}`);
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
}

// One throwaway cluster and two servers of the production build for the whole run: the rule of the hardware key on
// (3100) and off (3101). The run hands its addresses to the tests through the environment, the documented way of
// Playwright. What is torn down here was made here.
export default async function setup(): Promise<() => Promise<void>> {
  const db = await startTestDb();
  const dir = mkdtempSync(join(tmpdir(), 'wartungszentrale-e2e-'));
  const anchorFile = join(dir, 'ankers.jsonl');
  const servers: ChildProcess[] = [];
  const logs: { end(callback: () => void): void }[] = [];
  let gateway: Gateway | null = null;
  const teardown = async (): Promise<void> => {
    for (const server of servers) server.kill();
    await Promise.all(logs.map((log) => new Promise<void>((resolve) => log.end(() => resolve()))));
    await gateway?.stop();
    await db.stop();
    rmSync(dir, { recursive: true, force: true });
  };
  try {
    // The gateway of the run: the door the frames of the desk go out through.
    gateway = await startGateway(GATEWAY_PORT);
    // The first anchor on the empty chain, right after the migration, as the rollout makes it.
    await promisify(execFile)(
      process.execPath,
      [join(ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs'), 'src/cli/main.ts', 'anchor', 'create'],
      { cwd: ROOT, env: { ...process.env, APP_DATABASE_URL: db.appUrl, ANCHOR_FILE: anchorFile }, windowsHide: true },
    );
    for (const [index, port] of PORTS.entries()) {
      const log = createWriteStream(join(dir, `server-${port}.log`), { mode: 0o600 });
      logs.push(log);
      // next start warns about output: 'standalone' and serves all the same (read in next/dist/server/next.js, 16.4.6).
      const server = spawn(process.execPath, [join(ROOT, 'node_modules', 'next', 'dist', 'bin', 'next'), 'start', '-p', String(port)], {
        cwd: ROOT,
        env: {
          ...process.env, NODE_ENV: 'production', NEXT_TELEMETRY_DISABLED: '1',
          APP_DATABASE_URL: db.appUrl, ANCHOR_FILE: anchorFile, ADDRESS_TAG_KEY: randomBytes(24).toString('hex'),
          DEVICE_ZONES: 'wartung-dev-kunden.test=kunden,wartung-dev-intern.test=intern',
          CONSOLE_ORIGIN: `http://localhost:${port}`, REQUIRE_HARDWARE_KEY: index === 0 ? '1' : '0',
          ALLOW_WEB_RECOVERY: '1',
          // The door to the far machine for the run: the frames of the desk go out through it.
          RUSTDESK_GATEWAY_URL: gateway?.url ?? '',
        },
        windowsHide: true,
      });
      servers.push(server);
      server.stdout?.pipe(log);
      server.stderr?.pipe(log, { end: false });
    }
    for (const port of PORTS) await answers(port);
  } catch (error) {
    await teardown();
    throw error;
  }
  process.env.E2E_APP_URL = db.appUrl;
  process.env.E2E_OWNER_URL = db.ownerUrl;
  process.env.E2E_LOG_DIR = dir;
  process.env.E2E_ANCHOR_FILE = anchorFile;
  return teardown;
}
