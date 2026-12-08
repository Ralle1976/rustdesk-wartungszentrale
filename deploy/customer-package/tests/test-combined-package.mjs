import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';

import {
  EXPECTED_ZIP_PATHS,
  OFFICIAL_WIN_SHA256,
  OUTPUT_SHA256_NAME,
  OUTPUT_ZIP_NAME,
  WIN_BINARY_NAME,
} from '../build-combined-package.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PACKAGE_DIR = path.resolve(__dirname, '..');
const REPO_ROOT = path.resolve(PACKAGE_DIR, '..', '..');

const BUILDER_MJS = path.join(PACKAGE_DIR, 'build-combined-package.mjs');
const BUILDER_PS1 = path.join(PACKAGE_DIR, 'build-combined-package.ps1');
const README_COMBINED = path.join(PACKAGE_DIR, 'README-COMBINED.md');

const SH_SCRIPTS = [
  path.join(PACKAGE_DIR, 'install-rustdesk-linux.sh'),
  path.join(PACKAGE_DIR, 'Install-RustDesk-Workstation-Linux.sh'),
  path.join(PACKAGE_DIR, 'Install-RustDesk-Server-Linux.sh'),
];

// The bash.exe of the Git installation on this machine. The two default paths cover a
// Git in "C:\\Program Files\\Git"; a Git somewhere else is found through "where bash" or
// through the directory of the git.exe that "where git" names. null means: no bash here,
// and the tests that need one are skipped instead of failing the whole suite.
function resolveBash() {
  if (process.platform === 'win32') {
    const candidates = [
      process.env.GIT_BASH,
      'C:\\Program Files\\Git\\bin\\bash.exe',
      'C:\\Program Files\\Git\\usr\\bin\\bash.exe',
    ].filter(Boolean);
    for (const candidate of candidates) {
      if (fs.existsSync(candidate)) {
        return { cmd: candidate, prefixArgs: [] };
      }
    }
    const where = (name) => {
      const res = spawnSync('where', [name], { encoding: 'utf8', timeout: 10000 });
      return (res.stdout || '').split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    };
    for (const found of where('bash.exe')) {
      if (fs.existsSync(found)) return { cmd: found, prefixArgs: [] };
    }
    for (const found of where('git.exe')) {
      const root = path.resolve(path.dirname(found), '..');
      for (const candidate of [path.join(root, 'bin', 'bash.exe'), path.join(root, 'usr', 'bin', 'bash.exe')]) {
        if (fs.existsSync(candidate)) return { cmd: candidate, prefixArgs: [] };
      }
    }
    return null;
  }
  return { cmd: '/usr/bin/env', prefixArgs: ['bash'] };
}

const BASH = resolveBash();
// Without a bash.exe on this machine the tests that need one are skipped instead of
// failing the whole suite.
const SKIP = BASH ? false : 'Kein bash.exe gefunden (Git Bash nicht installiert).';

function toPosixPath(p) {
  if (process.platform !== 'win32') return p;
  return p.replace(/\\/g, '/').replace(/^([A-Za-z]):/, (_, drive) => `/${drive.toLowerCase()}`);
}

// Test values from the documentation range of RFC 5737 and a synthetic key: the real
// server of the operator belongs in neither the source nor a test.
const TEST_SERVER = '192.0.2.10';
const TEST_KEY = 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=';

function runNodeBuilder(args, cwd = REPO_ROOT, extraEnv = null) {
  const res = spawnSync(process.execPath, [BUILDER_MJS, ...args], {
    cwd,
    encoding: 'utf8',
    timeout: 15000,
    env: {
      ...process.env,
      RUSTDESK_SERVER: TEST_SERVER,
      RUSTDESK_KEY: TEST_KEY,
      ...(extraEnv ?? {}),
    },
  });
  if (res.error) throw res.error;
  return res;
}

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex').toLowerCase();
}

function parseZipArchive(zipBuffer) {
  // Locate End of Central Directory (0x06054b50) from end.
  let eocdOffset = -1;
  const minOffset = Math.max(0, zipBuffer.length - 65557);
  for (let i = zipBuffer.length - 22; i >= minOffset; i -= 1) {
    if (zipBuffer.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  assert.ok(eocdOffset >= 0, 'ZIP EOCD signature not found');

  const totalEntries = zipBuffer.readUInt16LE(eocdOffset + 10);
  const cdOffset = zipBuffer.readUInt32LE(eocdOffset + 16);

  const entries = [];
  let ptr = cdOffset;
  for (let i = 0; i < totalEntries; i += 1) {
    assert.equal(zipBuffer.readUInt32LE(ptr), 0x02014b50, `Invalid CDFH signature at ${ptr}`);
    const versionMadeBy = zipBuffer.readUInt16LE(ptr + 4);
    const method = zipBuffer.readUInt16LE(ptr + 10);
    const expectedCrc = zipBuffer.readUInt32LE(ptr + 16);
    const compressedSize = zipBuffer.readUInt32LE(ptr + 20);
    const uncompressedSize = zipBuffer.readUInt32LE(ptr + 24);
    const nameLen = zipBuffer.readUInt16LE(ptr + 28);
    const extraLen = zipBuffer.readUInt16LE(ptr + 30);
    const commentLen = zipBuffer.readUInt16LE(ptr + 32);
    const externalAttrs = zipBuffer.readUInt32LE(ptr + 38);
    const localOffset = zipBuffer.readUInt32LE(ptr + 42);
    const name = zipBuffer.subarray(ptr + 46, ptr + 46 + nameLen).toString('utf8');

    assert.equal(zipBuffer.readUInt32LE(localOffset), 0x04034b50, `Invalid LFH signature for ${name}`);
    const lfhNameLen = zipBuffer.readUInt16LE(localOffset + 26);
    const lfhExtraLen = zipBuffer.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + lfhNameLen + lfhExtraLen;
    const payload = zipBuffer.subarray(dataStart, dataStart + compressedSize);

    let data;
    if (method === 0) {
      data = payload;
    } else if (method === 8) {
      data = zlib.inflateRawSync(payload);
    } else {
      throw new Error(`Unsupported ZIP compression method ${method} for ${name}`);
    }
    assert.equal(data.length, uncompressedSize, `Uncompressed size mismatch for ${name}`);

    entries.push({
      name,
      versionMadeBy,
      method,
      expectedCrc,
      externalAttrs,
      posixMode: (externalAttrs >>> 16) & 0o170777,
      data,
    });

    ptr += 46 + nameLen + extraLen + commentLen;
  }

  return entries;
}

function assertStrictlyCrlf(buf, name) {
  assert.ok(buf.length > 0, `${name} must not be empty`);
  let crlfCount = 0;
  for (let i = 0; i < buf.length; i += 1) {
    if (buf[i] === 0x0d) {
      assert.equal(buf[i + 1], 0x0a, `${name} contains bare CR at byte ${i}`);
      crlfCount += 1;
      i += 1;
    } else if (buf[i] === 0x0a) {
      assert.fail(`${name} contains bare LF at byte ${i}`);
    }
  }
  assert.ok(crlfCount > 0, `${name} must contain CRLF line endings`);
}

function copyPackageSourceFiles(targetDir) {
  const files = [
    'RustDesk-LICENCE.txt',
    'Install-RustDesk.cmd',
    'Install-RustDesk-Server.cmd',
    'install-rustdesk.ps1',
    'password.ps1',
    'install-rustdesk-linux.sh',
    'Install-RustDesk-Workstation-Linux.sh',
    'Install-RustDesk-Server-Linux.sh',
  ];
  fs.mkdirSync(targetDir, { recursive: true });
  for (const file of files) {
    fs.copyFileSync(path.join(PACKAGE_DIR, file), path.join(targetDir, file));
  }
}

test('1. Dry-Run with dummy binary succeeds (Exit 0), writes no ZIP, lists all 10 entries', () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'wz-comb-dry-'));
  try {
    const outDir = path.join(tmpRoot, 'dist');
    const dummyBin = path.join(tmpRoot, WIN_BINARY_NAME);
    const dummyBuf = Buffer.from('DUMMY_RUSTDESK_153_WINDOWS_BINARY');
    fs.writeFileSync(dummyBin, dummyBuf);
    const dummySha = sha256(dummyBuf);

    const res = runNodeBuilder([
      '--dry-run',
      '--out-dir',
      outDir,
      '--win-binary',
      dummyBin,
      '--expected-win-sha256',
      dummySha,
    ]);

    assert.equal(res.status, 0, res.stderr);
    assert.equal(fs.existsSync(path.join(outDir, OUTPUT_ZIP_NAME)), false);
    assert.equal(fs.existsSync(path.join(outDir, OUTPUT_SHA256_NAME)), false);
    assert.match(res.stdout, /Geplante ZIP-Eintraege \(10\)/);
    for (const entryPath of EXPECTED_ZIP_PATHS) {
      assert.ok(res.stdout.includes(entryPath), `Dry-run output missing entry: ${entryPath}`);
    }
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('2. Checksum mismatch aborts hard (Exit != 0) without creating ZIP or .sha256', () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'wz-comb-badsha-'));
  try {
    const outDir = path.join(tmpRoot, 'dist');
    const tamperedBin = path.join(tmpRoot, WIN_BINARY_NAME);
    fs.writeFileSync(tamperedBin, 'TAMPERED_EXE_BYTES');

    // Against official 1.5.3 hash
    const resOfficial = runNodeBuilder(['--out-dir', outDir, '--win-binary', tamperedBin]);
    assert.notEqual(resOfficial.status, 0);
    assert.match(resOfficial.stderr, /Pruefsumme/);
    assert.equal(fs.existsSync(path.join(outDir, OUTPUT_ZIP_NAME)), false);
    assert.equal(fs.existsSync(path.join(outDir, OUTPUT_SHA256_NAME)), false);

    // Against explicit wrong override hash
    const resOverride = runNodeBuilder([
      '--out-dir',
      outDir,
      '--win-binary',
      tamperedBin,
      '--expected-win-sha256',
      '0'.repeat(64),
    ]);
    assert.notEqual(resOverride.status, 0);
    assert.match(resOverride.stderr, /Pruefsumme/);
    assert.equal(fs.existsSync(path.join(outDir, OUTPUT_ZIP_NAME)), false);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('3. Real ZIP build + .sha256 verification + POSIX 0100755/LF/CRLF + byte-identical reproducibility', () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'wz-comb-build-'));
  try {
    const outDir1 = path.join(tmpRoot, 'dist-1');
    const outDir2 = path.join(tmpRoot, 'dist-2');
    const dummyBin = path.join(tmpRoot, WIN_BINARY_NAME);
    const dummyBuf = Buffer.from('MZ_DUMMY_RUSTDESK_153_BINARY_CONTENT_FOR_ZIP_TEST');
    fs.writeFileSync(dummyBin, dummyBuf);
    const dummySha = sha256(dummyBuf);

    const run1 = runNodeBuilder([
      '--out-dir',
      outDir1,
      '--win-binary',
      dummyBin,
      '--expected-win-sha256',
      dummySha,
    ]);
    assert.equal(run1.status, 0, run1.stderr);

    const zipPath1 = path.join(outDir1, OUTPUT_ZIP_NAME);
    const shaPath1 = path.join(outDir1, OUTPUT_SHA256_NAME);
    assert.ok(fs.existsSync(zipPath1));
    assert.ok(fs.existsSync(shaPath1));

    const zipBuf1 = fs.readFileSync(zipPath1);
    const actualZipSha1 = sha256(zipBuf1);
    const shaFileContent = fs.readFileSync(shaPath1, 'utf8');
    assert.equal(shaFileContent, `${actualZipSha1}  ${OUTPUT_ZIP_NAME}\n`);

    const entries = parseZipArchive(zipBuf1);
    assert.deepEqual(
      entries.map((e) => e.name),
      EXPECTED_ZIP_PATHS,
    );
    assert.equal(entries.some((e) => /new-device\.txt/i.test(e.name)), false);
    assert.equal(entries.some((e) => /tests\//i.test(e.name)), false);

    const byName = new Map(entries.map((e) => [e.name, e]));

    // Verify UNIX mode 0100755 & strictly LF on all 3 Linux .sh scripts
    for (const shPath of [
      'linux/install-rustdesk-linux.sh',
      'linux/Install-RustDesk-Workstation-Linux.sh',
      'linux/Install-RustDesk-Server-Linux.sh',
    ]) {
      const entry = byName.get(shPath);
      assert.ok(entry, `Missing ${shPath}`);
      assert.equal(entry.versionMadeBy >> 8, 3, `${shPath} must use UNIX creator OS (3)`);
      assert.equal(entry.posixMode, 0o100755, `${shPath} must have POSIX mode 0100755`);
      assert.equal(entry.data.includes(0x0d), false, `${shPath} in ZIP must contain 0 CR bytes`);
    }

    // Verify strictly CRLF on Windows .cmd & .ps1 files
    for (const winScript of [
      'windows/Install-RustDesk.cmd',
      'windows/Install-RustDesk-Server.cmd',
      'windows/install-rustdesk.ps1',
      'windows/password.ps1',
    ]) {
      const entry = byName.get(winScript);
      assert.ok(entry, `Missing ${winScript}`);
      assertStrictlyCrlf(entry.data, winScript);
    }

    // Verify binary payload intact
    const binEntry = byName.get(`windows/bin/${WIN_BINARY_NAME}`);
    assert.equal(sha256(binEntry.data), dummySha);

    // Determinism: second independent build produces byte-identical ZIP & SHA-256
    const run2 = runNodeBuilder([
      '--out-dir',
      outDir2,
      '--win-binary',
      dummyBin,
      '--expected-win-sha256',
      dummySha,
    ]);
    assert.equal(run2.status, 0, run2.stderr);
    const zipBuf2 = fs.readFileSync(path.join(outDir2, OUTPUT_ZIP_NAME));
    assert.equal(sha256(zipBuf2), actualZipSha1, 'Two builds must produce byte-identical ZIP SHA-256');
    assert.equal(zipBuf1.equals(zipBuf2), true);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('4. Line-ending gates reject CRLF in .sh and bare LF in .cmd with Exit != 0', () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'wz-comb-eol-'));
  try {
    const dummyBin = path.join(tmpRoot, WIN_BINARY_NAME);
    const dummyBuf = Buffer.from('DUMMY_BIN');
    fs.writeFileSync(dummyBin, dummyBuf);
    const dummySha = sha256(dummyBuf);

    // 4a. .sh with CRLF must fail
    const pkgBadSh = path.join(tmpRoot, 'pkg-bad-sh');
    const outBadSh = path.join(tmpRoot, 'out-bad-sh');
    copyPackageSourceFiles(pkgBadSh);
    const shTarget = path.join(pkgBadSh, 'Install-RustDesk-Workstation-Linux.sh');
    const shText = fs.readFileSync(shTarget, 'utf8').replace(/\n/g, '\r\n');
    fs.writeFileSync(shTarget, shText, 'utf8');

    const resSh = runNodeBuilder([
      '--package-dir',
      pkgBadSh,
      '--out-dir',
      outBadSh,
      '--win-binary',
      dummyBin,
      '--expected-win-sha256',
      dummySha,
    ]);
    assert.notEqual(resSh.status, 0);
    assert.match(resSh.stderr, /LF-Check fehlgeschlagen/);
    assert.equal(fs.existsSync(path.join(outBadSh, OUTPUT_ZIP_NAME)), false);

    // 4b. .cmd with bare LF must fail
    const pkgBadCmd = path.join(tmpRoot, 'pkg-bad-cmd');
    const outBadCmd = path.join(tmpRoot, 'out-bad-cmd');
    copyPackageSourceFiles(pkgBadCmd);
    const cmdTarget = path.join(pkgBadCmd, 'Install-RustDesk.cmd');
    const cmdText = fs.readFileSync(cmdTarget, 'utf8').replace(/\r\n/g, '\n');
    fs.writeFileSync(cmdTarget, cmdText, 'utf8');

    const resCmd = runNodeBuilder([
      '--package-dir',
      pkgBadCmd,
      '--out-dir',
      outBadCmd,
      '--win-binary',
      dummyBin,
      '--expected-win-sha256',
      dummySha,
    ]);
    assert.notEqual(resCmd.status, 0);
    assert.match(resCmd.stderr, /CRLF-Check fehlgeschlagen/);
    assert.equal(fs.existsSync(path.join(outBadCmd, OUTPUT_ZIP_NAME)), false);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('5. bash -n syntax check passes for all 3 .sh scripts via explicit Git Bash', { skip: SKIP }, () => {
  for (const script of SH_SCRIPTS) {
    const res = spawnSync(BASH.cmd, [...BASH.prefixArgs, '-n', toPosixPath(script)], {
      encoding: 'utf8',
      timeout: 15000,
    });
    assert.equal(res.error, undefined);
    assert.equal(res.status, 0, `bash -n failed for ${script}: ${res.stderr}`);
  }
});

test('6. Secret-Guard: 0 secrets, 0 hardcoded keys, 0 IPv4s, 0 credentials in builder, docs, and LIESMICH.txt', () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'wz-comb-sec-'));
  try {
    const outDir = path.join(tmpRoot, 'dist');
    const dummyBin = path.join(tmpRoot, WIN_BINARY_NAME);
    const dummyBuf = Buffer.from('SECRET_GUARD_DUMMY');
    fs.writeFileSync(dummyBin, dummyBuf);

    const buildRes = runNodeBuilder([
      '--out-dir',
      outDir,
      '--win-binary',
      dummyBin,
      '--expected-win-sha256',
      sha256(dummyBuf),
    ]);
    assert.equal(buildRes.status, 0, buildRes.stderr);

    const zipEntries = parseZipArchive(fs.readFileSync(path.join(outDir, OUTPUT_ZIP_NAME)));
    const liesmich = zipEntries.find((e) => e.name === 'LIESMICH.txt')?.data.toString('utf8') ?? '';
    assert.ok(liesmich.length > 100, 'LIESMICH.txt must be populated');

    const textsToCheck = [
      { label: 'build-combined-package.mjs', content: fs.readFileSync(BUILDER_MJS, 'utf8') },
      { label: 'build-combined-package.ps1', content: fs.readFileSync(BUILDER_PS1, 'utf8') },
      { label: 'README-COMBINED.md', content: fs.readFileSync(README_COMBINED, 'utf8') },
      { label: 'LIESMICH.txt', content: liesmich },
    ];

    const secretPatterns = [
      { name: 'Private Key block', regex: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
      { name: 'IPv4 address', regex: /\b\d{1,3}(?:\.\d{1,3}){3}\b/ },
      { name: 'GitHub/GitLab/Cloud token', regex: /\b(?:ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|glpat-[A-Za-z0-9_-]{20,}|AKIA[0-9A-Z]{16})\b/ },
      { name: 'Hardcoded server/key assignment', regex: /\b(?:host|key|password|token|secret)\s*=\s*['"][A-Za-z0-9+/=_-]{12,}['"]/i },
      { name: 'Bearer credential', regex: /Authorization:\s*Bearer\s+[A-Za-z0-9._-]{10,}/i },
    ];

    for (const item of textsToCheck) {
      for (const pattern of secretPatterns) {
        const match = item.content.match(pattern.regex);
        assert.equal(
          match,
          null,
          `Secret-Guard hit (${pattern.name}) in ${item.label}: ${match?.[0] ?? ''}`,
        );
      }
    }

    // Sanity: official public Windows installer SHA-256 constant matches expected 64-hex length
    assert.match(OFFICIAL_WIN_SHA256, /^[0-9a-f]{64}$/);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('7. .gitignore ignores dist ZIPs, Windows/Linux installers, and new-device.txt', () => {
  const ignoredPaths = [
    'dist/RustDesk-Kundenpaket-Win-Linux-1.5.3.zip',
    'dist/RustDesk-Kundenpaket-Win-Linux-1.5.3.zip.sha256',
    'deploy/customer-package/dist/test.zip',
    'deploy/customer-package/test.zip',
    'deploy/customer-package/test.zip.sha256',
    'deploy/customer-package/bin/rustdesk-1.5.3-x86_64.exe',
    'deploy/customer-package/bin/rustdesk-1.5.3-x86_64.deb',
    'deploy/customer-package/new-device.txt',
  ];

  for (const relPath of ignoredPaths) {
    const res = spawnSync('git', ['check-ignore', '-q', relPath], {
      cwd: REPO_ROOT,
      encoding: 'utf8',
      timeout: 15000,
    });
    assert.equal(res.error, undefined);
    assert.equal(res.status, 0, `Expected '${relPath}' to be ignored by .gitignore`);
  }
});

test('8. PowerShell wrapper check (build-combined-package.ps1 -DryRun) exits 0', { skip: process.platform !== 'win32' }, () => {
  const psRes = spawnSync(
    'powershell',
    [
      '-NoProfile',
      '-ExecutionPolicy',
      'Bypass',
      '-File',
      BUILDER_PS1,
      '-DryRun',
      '-Server',
      TEST_SERVER,
      '-Key',
      TEST_KEY,
    ],
    {
      cwd: REPO_ROOT,
      encoding: 'utf8',
      timeout: 15000,
    },
  );
  assert.equal(psRes.error, undefined);
  assert.equal(psRes.status, 0, `PowerShell wrapper failed: ${psRes.stderr}`);
  assert.match(psRes.stdout, /Geplante ZIP-Eintraege \(10\)/);
});


test('9. The builder refuses to build a package without server address and public key', () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'wz-comb-noserver-'));
  try {
    const outDir = path.join(tmpRoot, 'dist');
    const dummyBin = path.join(tmpRoot, WIN_BINARY_NAME);
    const dummyBuf = Buffer.from('NO_SERVER_DUMMY');
    fs.writeFileSync(dummyBin, dummyBuf);

    const res = runNodeBuilder(
      ['--out-dir', outDir, '--win-binary', dummyBin, '--expected-win-sha256', sha256(dummyBuf)],
      REPO_ROOT,
      { RUSTDESK_SERVER: '', RUSTDESK_KEY: '' },
    );
    assert.notEqual(res.status, 0, 'the builder must refuse to build without the server values');
    assert.match(res.stderr, /Serveradresse oder oeffentlicher Schluessel fehlen/);
    assert.equal(fs.existsSync(path.join(outDir, OUTPUT_ZIP_NAME)), false);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('10. The package carries the server values and no placeholder', () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'wz-comb-values-'));
  try {
    const outDir = path.join(tmpRoot, 'dist');
    const dummyBin = path.join(tmpRoot, WIN_BINARY_NAME);
    const dummyBuf = Buffer.from('SERVER_VALUES_DUMMY');
    fs.writeFileSync(dummyBin, dummyBuf);

    const res = runNodeBuilder([
      '--out-dir',
      outDir,
      '--win-binary',
      dummyBin,
      '--expected-win-sha256',
      sha256(dummyBuf),
    ]);
    assert.equal(res.status, 0, res.stderr);

    const entries = parseZipArchive(fs.readFileSync(path.join(outDir, OUTPUT_ZIP_NAME)));
    for (const name of ['windows/install-rustdesk.ps1', 'linux/install-rustdesk-linux.sh']) {
      const entry = entries.find((e) => e.name === name);
      assert.ok(entry, `${name} must be part of the package`);
      const text = entry.data.toString('utf8');
      assert.ok(text.includes(TEST_SERVER), `${name} must carry the server address`);
      assert.ok(text.includes(TEST_KEY), `${name} must carry the public key`);
      assert.equal(text.includes('__RUSTDESK_SERVER__'), false, `${name} must not keep the server placeholder`);
      assert.equal(text.includes('__RUSTDESK_KEY__'), false, `${name} must not keep the key placeholder`);
    }
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('11. The installation scripts of the source carry no server address and no key', () => {
  // The server values belong into the package at build time, not into the source. The
  // guard reads every script that ends up in the package.
  const scripts = [
    'install-rustdesk.ps1',
    'install-rustdesk-linux.sh',
    'Install-RustDesk.cmd',
    'Install-RustDesk-Server.cmd',
    'Install-RustDesk-Workstation-Linux.sh',
    'Install-RustDesk-Server-Linux.sh',
  ];
  const placeholders = ['__RUSTDESK_SERVER__', '__RUSTDESK_KEY__', '__RUSTDESK_API_SERVER__', '__RUSTDESK_RELAY_SERVER__'];
  for (const name of scripts) {
    // The placeholders are the names that the builder writes over. They are neither an
    // address nor a key; every other value in these scripts would be one.
    const content = placeholders
      .reduce((text, marker) => text.split(marker).join(''), fs.readFileSync(path.join(PACKAGE_DIR, name), 'utf8'));
    assert.equal(
      /\b\d{1,3}(?:\.\d{1,3}){3}\b/.test(content),
      false,
      `${name} must not carry an IPv4 address`,
    );
    assert.equal(
      /\b(?:host|key|password|token|secret)\s*=\s*['"][A-Za-z0-9+/=_-]{12,}['"]/i.test(content),
      false,
      `${name} must not carry a hardcoded key`,
    );
  }
});

test('12. The Windows entry points read no argument of the caller', () => {
  // A caller controlled value that reaches the command line of the elevated PowerShell is
  // a command injection. The device type is written in as a fixed word.
  for (const name of ['Install-RustDesk.cmd', 'Install-RustDesk-Server.cmd']) {
    const content = fs.readFileSync(path.join(PACKAGE_DIR, name), 'utf8');
    assert.equal(content.includes('%~1'), false, `${name} must not read %~1`);
    assert.equal(content.includes('%*'), false, `${name} must not read %*`);
    assert.equal(/%[A-Za-z_][A-Za-z0-9_]*%/.test(content), false, `${name} must not expand any variable`);
    assert.match(content, /-DeviceType (Workstation|Server)'"/, `${name} must fix the device type`);
  }
});

test('13. The builder packs only a server address and a key the installers accept', () => {
  // The address goes into the client as a comma separated list of key=value pairs and onto
  // its command line: a comma would add a pair of its own, a quote, a space or a line break
  // would end the value there. A value the installers refuse is refused here as well, before
  // anything is written: no package with it exists.
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'wz-comb-shape-'));
  try {
    const outDir = path.join(tmpRoot, 'dist');
    const dummyBin = path.join(tmpRoot, WIN_BINARY_NAME);
    const dummyBuf = Buffer.from('SHAPE_DUMMY');
    fs.writeFileSync(dummyBin, dummyBuf);
    const buildArgs = ['--out-dir', outDir, '--win-binary', dummyBin, '--expected-win-sha256', sha256(dummyBuf)];

    const refused = [
      ['--server', 'example.com,key=x', /Ungueltige Serveradresse/],
      ['--server', "exa'mple", /Ungueltige Serveradresse/],
      ['--server', 'exa mple', /Ungueltige Serveradresse/],
      ['--server', 'exa\nmple', /Ungueltige Serveradresse/],
      ['--key', 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=', /Ungueltiger oeffentlicher Schluessel/],
      ['--key', 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"AAAA=', /Ungueltiger oeffentlicher Schluessel/],
    ];
    for (const [option, value, message] of refused) {
      const res = runNodeBuilder([...buildArgs, option, value]);
      assert.notEqual(res.status, 0, `${option} ${JSON.stringify(value)} must be refused`);
      assert.match(res.stderr, message);
      assert.equal(fs.existsSync(outDir), false, `${option} ${JSON.stringify(value)}: nothing is written`);
    }

    // An IPv6 address in brackets with a port is one of the two shapes: the build goes through
    // and the package carries it.
    const server = '[2001:db8::1]:21116';
    const accepted = runNodeBuilder([...buildArgs, '--server', server]);
    assert.equal(accepted.status, 0, accepted.stderr);
    const entries = parseZipArchive(fs.readFileSync(path.join(outDir, OUTPUT_ZIP_NAME)));
    for (const name of ['windows/install-rustdesk.ps1', 'linux/install-rustdesk-linux.sh']) {
      assert.ok(entries.find((e) => e.name === name).data.toString('utf8').includes(server), `${name} carries the server address`);
    }
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('14. The builder validates the api and relay addresses and writes them into both installers', () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'wz-comb-apival-'));
  try {
    const outDir = path.join(tmpRoot, 'dist');
    const dummyBin = path.join(tmpRoot, WIN_BINARY_NAME);
    const dummyBuf = Buffer.from('API_RELAY_DUMMY');
    fs.writeFileSync(dummyBin, dummyBuf);
    const buildArgs = ['--out-dir', outDir, '--win-binary', dummyBin, '--expected-win-sha256', sha256(dummyBuf)];

    // The api address is the base of the heartbeat URL: only a full https address reaches the
    // console. The relay takes a host or IP, never a scheme.
    const refused = [
      ['--api-server', 'example.com', /Ungueltige Api-Server-Adresse/],
      ['--api-server', 'http://example.com', /Ungueltige Api-Server-Adresse/],
      ['--api-server', 'https://exa mple', /Ungueltige Api-Server-Adresse/],
      ['--relay-server', 'https://example.com', /Ungueltige Relay-Server-Adresse/],
      ['--relay-server', 'exa mple', /Ungueltige Relay-Server-Adresse/],
    ];
    for (const [option, value, message] of refused) {
      const res = runNodeBuilder([...buildArgs, option, value]);
      assert.notEqual(res.status, 0, `${option} ${JSON.stringify(value)} must be refused`);
      assert.match(res.stderr, message);
      assert.equal(fs.existsSync(outDir), false, `${option} ${JSON.stringify(value)}: nothing is written`);
    }

    // An IPv6 api address with a port and a bracketed relay host go through and reach both
    // installers of the package.
    const accepted = runNodeBuilder([
      ...buildArgs,
      '--api-server',
      'https://[2001:db8::1]:21114',
      '--relay-server',
      '[2001:db8::1]:21117',
    ]);
    assert.equal(accepted.status, 0, accepted.stderr);
    const entries = parseZipArchive(fs.readFileSync(path.join(outDir, OUTPUT_ZIP_NAME)));
    for (const name of ['windows/install-rustdesk.ps1', 'linux/install-rustdesk-linux.sh']) {
      const text = entries.find((e) => e.name === name).data.toString('utf8');
      assert.ok(text.includes('https://[2001:db8::1]:21114'), `${name} carries the api address`);
      assert.ok(text.includes('[2001:db8::1]:21117'), `${name} carries the relay address`);
      assert.equal(text.includes('__RUSTDESK_API_SERVER__'), false, `${name} must not keep the api placeholder`);
      assert.equal(text.includes('__RUSTDESK_RELAY_SERVER__'), false, `${name} must not keep the relay placeholder`);
    }
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('15. A package without api and relay addresses is legal and warns about the console', () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'wz-comb-noapi-'));
  try {
    const outDir = path.join(tmpRoot, 'dist');
    const dummyBin = path.join(tmpRoot, WIN_BINARY_NAME);
    const dummyBuf = Buffer.from('NO_API_DUMMY');
    fs.writeFileSync(dummyBin, dummyBuf);

    const res = runNodeBuilder(
      ['--out-dir', outDir, '--win-binary', dummyBin, '--expected-win-sha256', sha256(dummyBuf)],
      REPO_ROOT,
      { RUSTDESK_API_SERVER: '', RUSTDESK_RELAY_SERVER: '' },
    );
    assert.equal(res.status, 0, res.stderr);
    assert.match(res.stderr, /WARNUNG: Keine Api-Server-Adresse gesetzt/);

    // Both installers carry the empty values: the client derives the console and relay
    // addresses from the rendezvous host, which is the single-host setup.
    const entries = parseZipArchive(fs.readFileSync(path.join(outDir, OUTPUT_ZIP_NAME)));
    for (const name of ['windows/install-rustdesk.ps1', 'linux/install-rustdesk-linux.sh']) {
      const text = entries.find((e) => e.name === name).data.toString('utf8');
      assert.equal(text.includes('__RUSTDESK_API_SERVER__'), false, `${name} must not keep the api placeholder`);
      assert.equal(text.includes('__RUSTDESK_RELAY_SERVER__'), false, `${name} must not keep the relay placeholder`);
    }
    const winText = entries.find((e) => e.name === 'windows/install-rustdesk.ps1').data.toString('utf8');
    assert.match(winText, /\$ApiServer\s*=\s*''/);
    const linuxText = entries.find((e) => e.name === 'linux/install-rustdesk-linux.sh').data.toString('utf8');
    assert.match(linuxText, /API_SERVER="\$\{RUSTDESK_API_SERVER:-\}"/);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
