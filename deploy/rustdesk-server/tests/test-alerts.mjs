import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { resolveBash, toPosixPath, SKIP } from './bash.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const SERVER_DIR = path.resolve(__dirname, '..');
const SCRIPT = path.join(SERVER_DIR, 'alerts', 'rustdesk-alerts.sh');

const BASH = resolveBash();

// The log lines the server writes. The formats are the ones of rustdesk-server 1.1.16:
// the address of update_pk is a SocketAddr, and the takeover attempts have their own
// messages in rendezvous_server.rs.
const LOG_TAKEOVER = [
  '2026-11-29 10:00:00 INFO  [src/rendezvous_server.rs:102] update_pk 123456789 SocketAddr { ip: 198.51.100.20, port: 21116 } 4f2c-uuid pk-a',
  '2026-11-29 10:00:07 INFO  [src/rendezvous_server.rs:102] update_pk 123456789 SocketAddr { ip: 198.51.100.21, port: 21116 } 4f2c-uuid pk-a',
].join('\n');

const LOG_SINGLE = [
  '2026-11-29 10:00:00 INFO  [src/rendezvous_server.rs:102] update_pk 987654321 SocketAddr { ip: 198.51.100.30, port: 21116 } 8ab1-uuid pk-b',
  '2026-11-29 10:00:07 INFO  [src/rendezvous_server.rs:102] update_pk 987654321 SocketAddr { ip: 198.51.100.30, port: 21116 } 8ab1-uuid pk-b',
].join('\n');

const LOG_KEY_MISMATCH = [
  '2026-11-29 10:00:11 WARN  [src/rendezvous_server.rs:361] Peer 123456789 ip/pk mismatch: 198.51.100.20/pk-a vs 198.51.100.22/pk-z',
].join('\n');

const LOG_UUID_MISMATCH = [
  '2026-11-29 10:00:12 WARN  [src/rendezvous_server.rs:373] Peer 123456789 uuid mismatch: 4f2c-uuid vs 9e77-uuid',
].join('\n');

const LOG_IP_CHANGE = [
  '2026-11-29 10:00:13 INFO  [src/rendezvous_server.rs:597] IP change of 123456789 from 198.51.100.20 to 198.51.100.22',
].join('\n');

const LOG_INVALID_KEY = Array.from(
  { length: 5 },
  (_, i) => `2026-11-29 10:0${i}:00 WARN  [src/relay_server.rs:431] Relay authentication failed for 198.51.100.${40 + i}`,
).join('\n');

// A mock of "docker": the container list and one log file per container.
function createMockDocker(tmpRoot, logs) {
  const mockBin = path.join(tmpRoot, 'mock-bin');
  const logDir = path.join(tmpRoot, 'logs');
  fs.mkdirSync(mockBin, { recursive: true });
  fs.mkdirSync(logDir, { recursive: true });
  const names = Object.keys(logs);
  fs.writeFileSync(path.join(logDir, 'containers.txt'), `${names.join('\n')}\n`, 'utf8');
  for (const [name, content] of Object.entries(logs)) {
    fs.writeFileSync(path.join(logDir, `${name}.log`), `${content}\n`, 'utf8');
  }
  const mock = path.join(mockBin, 'docker');
  fs.writeFileSync(
    mock,
    [
      '#!/usr/bin/env bash',
      'if [ "$1" = "ps" ]; then cat "$MOCK_LOG_DIR/containers.txt"; exit 0; fi',
      'if [ "$1" = "logs" ]; then',
      '  name="${4:-}"',
      '  [ -f "$MOCK_LOG_DIR/$name.log" ] && cat "$MOCK_LOG_DIR/$name.log"',
      '  exit 0',
      'fi',
      'exit 0',
      '',
    ].join('\n'),
    { encoding: 'utf8', mode: 0o755 },
  );
  return { mockBin, logDir };
}

function runAlerts(tmpRoot, logs) {
  const { mockBin, logDir } = createMockDocker(tmpRoot, logs);
  const stateDir = path.join(tmpRoot, 'state');
  const logFile = path.join(tmpRoot, 'alerts.log');
  const res = spawnSync(
    BASH.cmd,
    [...BASH.prefixArgs, toPosixPath(SCRIPT)],
    {
      encoding: 'utf8',
      timeout: 30000,
      env: {
        ...process.env,
        PATH: `${toPosixPath(mockBin)}:${process.env.PATH}`,
        MOCK_LOG_DIR: toPosixPath(logDir),
        RUSTDESK_ALERT_STATE_DIR: toPosixPath(stateDir),
        RUSTDESK_ALERT_LOG: toPosixPath(logFile),
      },
    },
  );
  const written = fs.existsSync(logFile) ? fs.readFileSync(logFile, 'utf8') : '';
  return { res, written };
}

test('1. A device id that registers from two addresses fires an id_hijack alert', { skip: SKIP }, () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'wz-alert-takeover-'));
  try {
    const { res, written } = runAlerts(tmpRoot, {
      'rustdesk-kunden-hbbs': LOG_TAKEOVER,
      'rustdesk-kunden-hbbr': '',
    });
    assert.equal(res.error, undefined);
    assert.match(written, /id_hijack/);
    assert.match(written, /registered from several addresses/);
    // The alert names its instance, so that a customer incident is not read as an internal one.
    assert.match(written, /rustdesk-kunden/);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('2. A device id that always registers from the same address fires nothing', { skip: SKIP }, () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'wz-alert-single-'));
  try {
    const { written } = runAlerts(tmpRoot, {
      'rustdesk-kunden-hbbs': LOG_SINGLE,
      'rustdesk-kunden-hbbr': '',
    });
    assert.equal(written.includes('id_hijack'), false, `no takeover expected, got: ${written}`);
    assert.equal(written.trim(), '', `no alert expected, got: ${written}`);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('3. The takeover signatures of the server itself are read', { skip: SKIP }, () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'wz-alert-signatures-'));
  try {
    const { written } = runAlerts(tmpRoot, {
      'rustdesk-intern-hbbs': LOG_KEY_MISMATCH,
      'rustdesk-intern-hbbr': LOG_UUID_MISMATCH,
    });
    assert.match(written, /id_hijack/);
    assert.match(written, /key that does not match/);
    assert.match(written, /uuid that does not match/);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('4. An address change of a device id is reported', { skip: SKIP }, () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'wz-alert-ipchange-'));
  try {
    const { written } = runAlerts(tmpRoot, {
      'rustdesk-kunden-hbbs': LOG_IP_CHANGE,
      'rustdesk-kunden-hbbr': '',
    });
    assert.match(written, /id_change/);
    assert.match(written, /address change/);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('5. Two instances are counted on their own', { skip: SKIP }, () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'wz-alert-zones-'));
  try {
    const { written } = runAlerts(tmpRoot, {
      'rustdesk-kunden-hbbs': LOG_TAKEOVER,
      'rustdesk-kunden-hbbr': '',
      'rustdesk-intern-hbbs': LOG_SINGLE,
      'rustdesk-intern-hbbr': '',
    });
    // The customer instance reports the takeover, the internal one does not.
    assert.match(written, /id_hijack rustdesk-kunden/);
    assert.equal(/id_hijack rustdesk-intern/.test(written), false, `internal zone must stay quiet: ${written}`);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('6. Wrong keys are still reported when the threshold is reached', { skip: SKIP }, () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'wz-alert-invalidkey-'));
  try {
    const { written } = runAlerts(tmpRoot, {
      'rustdesk-kunden-hbbr': LOG_INVALID_KEY,
    });
    assert.match(written, /relay/);
    assert.match(written, /invalid key 5 times/);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
