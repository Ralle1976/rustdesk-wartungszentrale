#!/usr/bin/env node
/**
 * Unified 1-Click Windows Builder for Wartungszentrale (Variante 1 & Variante 2).
 * Injects validated operator configuration (and optionally the SHA-256-verified
 * unmodified RustDesk 1.5.3 binary) into the compiled native C++17 stubs via
 * `wartung-pack.exe` — completely free of PowerShell/CMD scripts.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const REPO_ROOT = resolve(__dirname, '..', '..');

export const RUSTDESK_VERSION = '1.5.3';
export const RUSTDESK_SHA256 =
  '523ba0efbf62a21739961b62c7daaffb44d3da86139c546b364fd4e1333ed249';
export const RUSTDESK_DOWNLOAD_URL =
  'https://github.com/rustdesk/rustdesk/releases/download/1.5.3/rustdesk-1.5.3-x86_64.exe';

export function validateOperatorInputs({
  server,
  key,
  relay = '',
  apiServer = '',
  operator = 'IT-Support',
  enrollmentUrl = '',
}) {
  const s = String(server ?? '').trim();
  const r = String(relay ?? '').trim();
  const api = String(apiServer ?? '').trim();
  const k = String(key ?? '').trim();
  const op = String(operator ?? 'IT-Support').trim() || 'IT-Support';
  const url = String(enrollmentUrl ?? '').trim();

  if (!s || s.includes('__RUSTDESK_')) {
    throw new Error('Server address (--server or RUSTDESK_SERVER) is required.');
  }
  if (/[\s,"'<>|/\\]/.test(s)) {
    throw new Error('Server address contains invalid characters.');
  }
  if (r && /[\s,"'<>|/\\]/.test(r)) {
    throw new Error('Relay address (--relay) contains invalid characters.');
  }
  if (api && (!api.startsWith('https://') || /[\s,"'<>|\\]/.test(api))) {
    throw new Error('API server (--api-server) must start with https:// and contain no whitespace.');
  }
  if (!k || k.includes('__RUSTDESK_') || !/^[A-Za-z0-9+/]{43}=$/.test(k)) {
    throw new Error('Public key (--key or RUSTDESK_KEY) must be a valid 44-char Base64 Ed25519 key.');
  }
  if (url && (!url.startsWith('https://') || /\s/.test(url))) {
    throw new Error('Enrollment URL must start with https:// and contain no whitespace.');
  }
  return { server: s, relay: r, apiServer: api, key: k, operator: op, enrollmentUrl: url };
}

export function sha256File(filePath) {
  const hash = createHash('sha256');
  hash.update(readFileSync(filePath));
  return hash.digest('hex').toLowerCase();
}

export function findPackagedBinaries(buildDir) {
  const candidates = [buildDir, join(buildDir, 'Release'), join(buildDir, 'Debug')];
  for (const dir of candidates) {
    const pack = join(dir, 'wartung-pack.exe');
    const spontan = join(dir, 'Wartung-Spontan.exe');
    const festzugang = join(dir, 'Wartung-Festzugang-Setup.exe');
    if (existsSync(pack) && existsSync(spontan) && existsSync(festzugang)) {
      return { binDir: dir, pack, spontan, festzugang };
    }
  }
  throw new Error(
    `Compiled native stubs not found under ${buildDir}. Build deploy/one-click-windows with CMake first.`,
  );
}

export function buildOneClickSuite({
  server,
  key,
  relay = '',
  apiServer = '',
  operator = 'IT-Support',
  enrollmentUrl = '',
  enrollmentToken = '',
  buildDir = join(REPO_ROOT, 'build', 'one-click'),
  outDir = join(REPO_ROOT, 'dist', 'one-click'),
  embedBinary = '',
  dryRun = false,
}) {
  const clean = validateOperatorInputs({ server, key, relay, apiServer, operator, enrollmentUrl });

  let embedPath = '';
  if (embedBinary) {
    embedPath = resolve(embedBinary);
    if (!existsSync(embedPath)) {
      throw new Error(`Embedded RustDesk binary not found: ${embedPath}`);
    }
    const actualSha = sha256File(embedPath);
    if (actualSha !== RUSTDESK_SHA256) {
      throw new Error(
        `SHA-256 mismatch for ${embedPath}: expected ${RUSTDESK_SHA256}, got ${actualSha}`,
      );
    }
  }

  const bins = findPackagedBinaries(resolve(buildDir));
  const targets = [
    {
      name: 'Wartung-Spontan.exe',
      template: bins.spontan,
      config: {
        mode: 'spontan',
        profile: 'workstation',
        server: clean.server,
        relay_server: clean.relay,
        api_server: clean.apiServer,
        key: clean.key,
        operator_name: clean.operator,
        enrollment_url: '',
        enrollment_token: '',
        rustdesk_version: RUSTDESK_VERSION,
        rustdesk_sha256: RUSTDESK_SHA256,
        rustdesk_download_url: RUSTDESK_DOWNLOAD_URL,
      },
    },
    {
      name: 'Wartung-Festzugang-Arbeitsplatz.exe',
      template: bins.festzugang,
      config: {
        mode: 'festzugang',
        profile: 'workstation',
        server: clean.server,
        relay_server: clean.relay,
        api_server: clean.apiServer,
        key: clean.key,
        operator_name: clean.operator,
        enrollment_url: clean.enrollmentUrl,
        enrollment_token: enrollmentToken,
        rustdesk_version: RUSTDESK_VERSION,
        rustdesk_sha256: RUSTDESK_SHA256,
        rustdesk_download_url: RUSTDESK_DOWNLOAD_URL,
      },
    },
    {
      name: 'Wartung-Festzugang-Server.exe',
      template: bins.festzugang,
      config: {
        mode: 'festzugang',
        profile: 'server',
        server: clean.server,
        relay_server: clean.relay,
        api_server: clean.apiServer,
        key: clean.key,
        operator_name: clean.operator,
        enrollment_url: clean.enrollmentUrl,
        enrollment_token: enrollmentToken,
        rustdesk_version: RUSTDESK_VERSION,
        rustdesk_sha256: RUSTDESK_SHA256,
        rustdesk_download_url: RUSTDESK_DOWNLOAD_URL,
      },
    },
  ];

  if (dryRun) {
    return {
      ok: true,
      dryRun: true,
      outDir: resolve(outDir),
      binDir: bins.binDir,
      embedded: Boolean(embedPath),
      outputs: targets.map((t) => join(resolve(outDir), t.name)),
    };
  }

  const resolvedOut = resolve(outDir);
  mkdirSync(resolvedOut, { recursive: true });
  const stageDir = mkdtempSync(join(tmpdir(), 'wz-oneclick-cfg-'));
  const results = [];

  try {
    for (const target of targets) {
      const cfgFile = join(stageDir, `${target.name}.json`);
      const outExe = join(resolvedOut, target.name);
      writeFileSync(cfgFile, `${JSON.stringify(target.config, null, 2)}\n`, 'utf8');

      const args = ['--template', target.template, '--config', cfgFile, '--out', outExe];
      if (embedPath) {
        args.push('--embed-binary', embedPath);
      }
      const res = spawnSync(bins.pack, args, { encoding: 'utf8' });
      if (res.error || res.status !== 0) {
        throw new Error(
          `wartung-pack failed for ${target.name}: ${(res.stderr || res.stdout || res.error?.message || '').trim()}`,
        );
      }
      results.push({
        name: target.name,
        path: outExe,
        sha256: sha256File(outExe),
      });
    }

    const sumsPath = join(resolvedOut, 'SHA256SUMS.txt');
    const sumsContent = results.map((r) => `${r.sha256} *${r.name}`).join('\n') + '\n';
    writeFileSync(sumsPath, sumsContent, 'utf8');

    return {
      ok: true,
      dryRun: false,
      outDir: resolvedOut,
      binDir: bins.binDir,
      embedded: Boolean(embedPath),
      artifacts: results,
      sumsPath,
    };
  } finally {
    rmSync(stageDir, { recursive: true, force: true });
  }
}

function main() {
  const { values } = parseArgs({
    options: {
      server: { type: 'string' },
      relay: { type: 'string', default: '' },
      'api-server': { type: 'string', default: '' },
      key: { type: 'string' },
      operator: { type: 'string', default: 'IT-Support' },
      'enrollment-url': { type: 'string', default: '' },
      'enrollment-token': { type: 'string', default: '' },
      'build-dir': { type: 'string', default: join(REPO_ROOT, 'build', 'one-click') },
      'out-dir': { type: 'string', default: join(REPO_ROOT, 'dist', 'one-click') },
      'embed-binary': { type: 'string', default: '' },
      'dry-run': { type: 'boolean', default: false },
    },
  });

  const summary = buildOneClickSuite({
    server: values.server ?? process.env.RUSTDESK_SERVER,
    relay: values.relay,
    apiServer: values['api-server'],
    key: values.key ?? process.env.RUSTDESK_KEY,
    operator: values.operator,
    enrollmentUrl: values['enrollment-url'],
    enrollmentToken: values['enrollment-token'] || process.env.WARTUNG_ENROLL_TOKEN || '',
    buildDir: values['build-dir'],
    outDir: values['out-dir'],
    embedBinary: values['embed-binary'],
    dryRun: Boolean(values['dry-run']),
  });

  console.log(JSON.stringify(summary, null, 2));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    main();
  } catch (err) {
    console.error(`ERROR: ${err.message}`);
    process.exit(1);
  }
}
