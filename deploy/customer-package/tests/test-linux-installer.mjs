import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { pathWithoutRustdesk } from './helpers/hermetic-path.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PACKAGE_DIR = path.resolve(__dirname, '..');

const MAIN_SCRIPT = path.join(PACKAGE_DIR, 'install-rustdesk-linux.sh');
const WORKSTATION_WRAPPER = path.join(PACKAGE_DIR, 'Install-RustDesk-Workstation-Linux.sh');
const SERVER_WRAPPER = path.join(PACKAGE_DIR, 'Install-RustDesk-Server-Linux.sh');

// Test values from the documentation range of RFC 5737 and a synthetic key: the real
// server of the operator belongs in neither the source nor a test.
const DEFAULT_SERVER = '192.0.2.10';
const DEFAULT_KEY = 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=';
// The installer reads the server values from the environment. The test sets them once, so
// that every run of the script finds them.
process.env.RUSTDESK_SERVER = DEFAULT_SERVER;
process.env.RUSTDESK_KEY = DEFAULT_KEY;

const SHA256_MAP = {
  'rustdesk-1.5.3-x86_64.deb': '81096d2f65fd43352540c351bca15bb0712a2a6f9efa4c95e9fff25cb97b3b81',
  'rustdesk-1.5.3-aarch64.deb': 'fa85e8d3ccd45e2e303c2d1359af5dc51aa93d880e39ba47c9b04bfabd82ae19',
  'rustdesk-unattended-wayland-1.5.3-x86_64.deb': '708f390c46c453352255ed6a1560da644c8381c51dd9b108cbf2a3ceca733e0d',
  'rustdesk-1.5.3-0.x86_64.rpm': 'bd5d036392ba6197ece89232c52e71c570e1160f9ac3c1a895c8383ac5911c70',
  'rustdesk-1.5.3-0.aarch64.rpm': 'a36cb8ff424896ffd10df9e9cd8d73b6a00a70128202ac2b550169ff84dd6868',
  'rustdesk-1.5.3-0.x86_64-suse.rpm': '3693a17c52682c453feb1cf300278b7a4baedb6e6c92a6ad5da0621cf46231e2',
  'rustdesk-1.5.3-0.aarch64-suse.rpm': '4871d3867e424ecbf4a998ee487be85de928a22b0e096a7159b1927562bd3d93',
  'rustdesk-1.5.3-0-x86_64.pkg.tar.zst': 'e880bc2c3dfb5e22a4a9418945fbe963453f7579bc5692237f24cb59eb1a278f',
};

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
// Without a bash.exe on this machine the suite has nothing to run. It is skipped then,
// and it does not fail.
const SKIP = BASH ? false : 'Kein bash.exe gefunden (Git Bash nicht installiert).';

// Git Bash puts /ucrt64/bin:/usr/bin in front of every PATH it starts with, whatever the
// caller put there. A mock that carries the name of a real tool (sha256sum, chmod) is
// therefore never the one that runs, and the run would test the tool of the host instead of
// the mock. Tests that depend on a mock winning that precedence run on the Linux job of CI.
const SKIP_MOCK_PRECEDENCE = SKIP || (process.platform === 'win32'
  ? 'Git Bash stellt /usr/bin vor jeden PATH; ein nachgebautes sha256sum kommt dort nicht zum Zug.'
  : false);

function toPosixPath(p) {
  if (process.platform !== 'win32') return p;
  return p.replace(/\\/g, '/').replace(/^([A-Za-z]):/, (_, drive) => `/${drive.toLowerCase()}`);
}

function runBash(args, options = {}) {
  const res = spawnSync(BASH.cmd, [...BASH.prefixArgs, ...args], {
    encoding: 'utf8',
    // A full mock run (test 6/7) takes around ten seconds on a fast machine, and the same
    // run next to two other suites takes longer than fifteen. The limit is a guard against
    // a hang, not a target: it must not turn a loaded machine into a failure.
    timeout: 60000,
    ...options,
  });
  if (res.error) {
    throw res.error;
  }
  return res;
}

function runWithMockPath(scriptPath, scriptArgs, mockBinDir, extraEnv = {}) {
  const posixMockBin = toPosixPath(mockBinDir);
  const posixScript = toPosixPath(scriptPath);
  // Behind the mocks comes the toolbox instead of the host PATH, see helpers/hermetic-path.mjs.
  const toolbox = pathWithoutRustdesk();
  // The search path goes into the environment, never into an argument: Git Bash rewrites an
  // argument that names a list of directories on the way from Windows into its own form, and
  // the rewritten list is one no shell can search ("exec: bash: not found"). Windows joins a
  // PATH with ';', POSIX with ':'; Git Bash converts the value on startup by itself.
  const searchPath = process.platform === 'win32'
    ? [mockBinDir, toolbox, process.env.PATH].filter(Boolean).join(';')
    : [posixMockBin, toolbox === null ? process.env.PATH : toolbox].join(':');
  const env = {
    ...process.env,
    PATH: searchPath,
    RUSTDESK_WAIT_RETRIES: '2',
    RUSTDESK_WAIT_INTERVAL: '0',
    ...extraEnv,
    MOCK_BIN: posixMockBin,
  };
  return runBash([posixScript, ...scriptArgs], { env });
}

function writeExecutableStub(dir, name, content) {
  const target = path.join(dir, name);
  fs.writeFileSync(target, content.replace(/\r\n/g, '\n'), { encoding: 'utf8', mode: 0o755 });
  return target;
}

function createMockEnv(tmpRoot, options = {}) {
  const {
    alreadyInstalled = false,
    badSha256 = false,
    mismatchOption = '',
    osReleaseId = 'ubuntu',
    osReleaseLike = 'debian',
    arch = 'x86_64',
  } = options;

  const mockBin = path.join(tmpRoot, 'mock-bin');
  const stateDir = path.join(tmpRoot, 'state');
  const binDir = path.join(tmpRoot, 'pkg-bin');
  fs.mkdirSync(mockBin, { recursive: true });
  fs.mkdirSync(stateDir, { recursive: true });
  fs.mkdirSync(binDir, { recursive: true });

  const logFile = path.join(stateDir, 'calls.log');
  const optionsFile = path.join(stateDir, 'rustdesk-options.kv');
  const passwordFile = path.join(stateDir, 'rustdesk-password.txt');
  const osReleaseFile = path.join(stateDir, 'os-release');

  fs.writeFileSync(logFile, '', 'utf8');
  fs.writeFileSync(optionsFile, '', 'utf8');
  fs.writeFileSync(
    osReleaseFile,
    `NAME="${osReleaseId}"\nID=${osReleaseId}\nID_LIKE="${osReleaseLike}"\n`,
    'utf8',
  );

  const posixLog = toPosixPath(logFile);
  const posixOpts = toPosixPath(optionsFile);
  const posixPw = toPosixPath(passwordFile);
  const posixMockBin = toPosixPath(mockBin);

  const rustdeskScript = `#!/usr/bin/env bash
set -euo pipefail
printf 'rustdesk %s\\n' "$*" >> "${posixLog}"
case "\${1:-}" in
  --config)
    val="\${2:-}"
    host="\${val#*host=}"
    host="\${host%%,*}"
    key="\${val#*key=}"
    {
      grep -v -E '^(custom-rendezvous-server|key|api-server|relay-server)=' "${posixOpts}" 2>/dev/null || true
      printf 'custom-rendezvous-server=%s\\n' "$host"
      printf 'key=%s\\n' "$key"
    } > "${posixOpts}.tmp"
    mv "${posixOpts}.tmp" "${posixOpts}"
    printf 'Done\\n'
    ;;
  --option)
    opt="\${2:-}"
    if [[ $# -ge 3 ]]; then
      val="$3"
      {
        grep -v -E "^\${opt}=" "${posixOpts}" 2>/dev/null || true
        printf '%s=%s\\n' "$opt" "$val"
      } > "${posixOpts}.tmp"
      mv "${posixOpts}.tmp" "${posixOpts}"
      printf 'Done\\n'
    else
      if [[ -n "${mismatchOption}" && "$opt" == "${mismatchOption}" ]]; then
        printf 'WRONG_VALUE\\n'
      else
        line="$(grep -E "^\${opt}=" "${posixOpts}" | tail -n 1 || true)"
        printf '%s\\n' "\${line#\${opt}=}"
      fi
    fi
    ;;
  --password)
    printf '%s' "\${2:-}" > "${posixPw}"
    printf 'Done\\n'
    ;;
  --get-id)
    printf '123456789\\n'
    ;;
  *)
    printf 'Unknown rustdesk arg: %s\\n' "$*" >&2
    exit 1
    ;;
esac
`;

  if (alreadyInstalled) {
    writeExecutableStub(mockBin, 'rustdesk', rustdeskScript);
  }

  writeExecutableStub(
    mockBin,
    'systemctl',
    `#!/usr/bin/env bash
set -euo pipefail
printf 'systemctl %s\\n' "$*" >> "${posixLog}"
exit 0
`,
  );

  const installerLogAndInstall = (tool) => `#!/usr/bin/env bash
set -euo pipefail
printf '${tool} %s\\n' "$*" >> "${posixLog}"
cat <<'RUSTDESK_EOF' > "${posixMockBin}/rustdesk"
${rustdeskScript}
RUSTDESK_EOF
chmod +x "${posixMockBin}/rustdesk" || true
exit 0
`;

  for (const mgr of ['apt-get', 'dpkg', 'dnf', 'rpm', 'zypper', 'pacman']) {
    writeExecutableStub(mockBin, mgr, installerLogAndInstall(mgr));
  }

  writeExecutableStub(
    mockBin,
    'curl',
    `#!/usr/bin/env bash
set -euo pipefail
printf 'curl %s\\n' "$*" >> "${posixLog}"
out=""
while [[ $# -gt 0 ]]; do
  if [[ "$1" == "-o" ]]; then
    out="$2"
    shift 2
  else
    shift
  fi
done
printf 'MOCK_PACKAGE_DATA' > "$out"
`,
  );

  const shaCases = Object.entries(SHA256_MAP)
    .map(([file, hash]) => `  *${file}) printf '%s  %s\\n' "${badSha256 ? '0'.repeat(64) : hash}" "$target" ;;`)
    .join('\n');

  writeExecutableStub(
    mockBin,
    'sha256sum',
    `#!/usr/bin/env bash
set -euo pipefail
target="$1"
printf 'sha256sum %s\\n' "$target" >> "${posixLog}"
case "$target" in
${shaCases}
  *)
    printf '%s  %s\\n' "${'f'.repeat(64)}" "$target"
    ;;
esac
`,
  );

  writeExecutableStub(
    mockBin,
    'chmod',
    `#!/usr/bin/env bash
set -euo pipefail
printf 'chmod %s\\n' "$*" >> "${posixLog}"
for bin in /usr/bin/chmod /bin/chmod; do
  if [[ -x "$bin" ]]; then
    exec "$bin" "$@"
  fi
done
exit 0
`,
  );

  writeExecutableStub(
    mockBin,
    'uname',
    `#!/usr/bin/env bash
if [[ "\${1:-}" == "-m" ]]; then
  printf '%s\\n' "${arch}"
else
  printf 'Linux\\n'
fi
`,
  );

  return { mockBin, stateDir, binDir, logFile, optionsFile, passwordFile, osReleaseFile };
}

function readLogLines(logFile) {
  return fs.readFileSync(logFile, 'utf8').split('\n').filter(Boolean);
}

test('1. Syntax check (bash -n), 0 CRLF, and NTFS-safe disjoint filenames', { skip: SKIP }, () => {
  const scripts = [MAIN_SCRIPT, WORKSTATION_WRAPPER, SERVER_WRAPPER];

  const entries = fs.readdirSync(PACKAGE_DIR);
  const lowerEntries = entries.map((e) => e.toLowerCase());
  assert.equal(new Set(lowerEntries).size, lowerEntries.length, 'Filenames in customer-package must be case-disjoint');
  assert.equal(entries.includes('Install-RustDesk-Linux.sh'), false, 'Forbidden colliding filename must not exist');

  for (const script of scripts) {
    const raw = fs.readFileSync(script);
    assert.equal(raw.includes(13), false, `${path.basename(script)} must not contain CR (\\r) bytes`);
    const res = runBash(['-n', toPosixPath(script)]);
    assert.equal(res.status, 0, `bash -n failed for ${script}: ${res.stderr}`);
  }
});

test('2. CLI argument validation (--help, invalid --type, unknown flag, invalid --wayland-unattended)', { skip: SKIP }, () => {
  const helpRes = runBash([toPosixPath(MAIN_SCRIPT), '--help']);
  assert.equal(helpRes.status, 0);
  assert.match(helpRes.stdout, /--type <workstation\|server>/);

  const badType = runBash([toPosixPath(MAIN_SCRIPT), '--type', 'invalid']);
  assert.notEqual(badType.status, 0);
  assert.match(badType.stderr, /Ungueltiger Wert fuer --type/);

  const unknownFlag = runBash([toPosixPath(MAIN_SCRIPT), '--does-not-exist']);
  assert.notEqual(unknownFlag.status, 0);
  assert.match(unknownFlag.stderr, /Unbekanntes Argument/);

  const badWayland = runBash([
    toPosixPath(MAIN_SCRIPT),
    '--dry-run',
    '--distro',
    'fedora',
    '--arch',
    'x86_64',
    '--wayland-unattended',
  ]);
  assert.notEqual(badWayland.status, 0);
  assert.match(badWayland.stderr, /--wayland-unattended wird nur fuer Debian\/Ubuntu x86_64 unterstuetzt/);
});

test('3. --dry-run works without root for workstation & server without creating new-device.txt', { skip: SKIP }, () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'rd-dry-'));
  try {
    const osRel = path.join(tmpRoot, 'os-release');
    fs.writeFileSync(osRel, 'ID=ubuntu\nID_LIKE=debian\n', 'utf8');
    const outWork = path.join(tmpRoot, 'out-work.txt');
    const outSrv = path.join(tmpRoot, 'out-srv.txt');

    const workRes = runBash([
      toPosixPath(MAIN_SCRIPT),
      '--dry-run',
      '--type',
      'workstation',
      '--arch',
      'x86_64',
      '--output',
      toPosixPath(outWork),
    ], {
      env: { ...process.env, OS_RELEASE_FILE: toPosixPath(osRel) },
    });
    assert.equal(workRes.status, 0, workRes.stderr);
    assert.equal(fs.existsSync(outWork), false);
    assert.match(workRes.stdout, /approve-mode=click/);
    assert.match(workRes.stdout, /enable-lan-discovery=N/);
    assert.match(workRes.stdout, /direct-server=N/);
    assert.match(workRes.stdout, /allow-remote-config-modification=N/);
    assert.match(workRes.stdout, /allow-auto-disconnect=Y/);
    assert.match(workRes.stdout, new RegExp(SHA256_MAP['rustdesk-1.5.3-x86_64.deb']));
    assert.equal(workRes.stdout.includes(DEFAULT_KEY), false, 'Dry-run output must not leak raw key');

    const srvRes = runBash([
      toPosixPath(MAIN_SCRIPT),
      '--dry-run',
      '--type',
      'server',
      '--arch',
      'x86_64',
      '--output',
      toPosixPath(outSrv),
    ], {
      env: { ...process.env, OS_RELEASE_FILE: toPosixPath(osRel), XDG_SESSION_TYPE: 'wayland' },
    });
    assert.equal(srvRes.status, 0, srvRes.stderr);
    assert.equal(fs.existsSync(outSrv), false);
    assert.match(srvRes.stdout, /approve-mode=password/);
    assert.match(srvRes.stdout, /allow-linux-headless=Y/);
    assert.match(srvRes.stdout, /DRM\/KMS-Capture/);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('4. Distro & architecture package/checksum matrix', { skip: SKIP }, () => {
  const cases = [
    { osId: 'ubuntu', arch: 'x86_64', extra: [], pkg: 'rustdesk-1.5.3-x86_64.deb' },
    { osId: 'debian', arch: 'x86_64', extra: ['--wayland-unattended'], pkg: 'rustdesk-unattended-wayland-1.5.3-x86_64.deb' },
    { osId: 'debian', arch: 'aarch64', extra: [], pkg: 'rustdesk-1.5.3-aarch64.deb' },
    { osId: 'fedora', arch: 'x86_64', extra: [], pkg: 'rustdesk-1.5.3-0.x86_64.rpm' },
    { osId: 'fedora', arch: 'aarch64', extra: [], pkg: 'rustdesk-1.5.3-0.aarch64.rpm' },
    { osId: 'opensuse-leap', arch: 'x86_64', extra: [], pkg: 'rustdesk-1.5.3-0.x86_64-suse.rpm' },
    { osId: 'opensuse-tumbleweed', arch: 'aarch64', extra: [], pkg: 'rustdesk-1.5.3-0.aarch64-suse.rpm' },
    { osId: 'arch', arch: 'x86_64', extra: [], pkg: 'rustdesk-1.5.3-0-x86_64.pkg.tar.zst' },
  ];

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'rd-matrix-'));
  try {
    for (const c of cases) {
      const osRel = path.join(tmpRoot, `os-${c.osId}-${c.arch}`);
      fs.writeFileSync(osRel, `ID=${c.osId}\n`, 'utf8');
      const res = runBash([
        toPosixPath(MAIN_SCRIPT),
        '--dry-run',
        '--arch',
        c.arch,
        ...c.extra,
      ], {
        env: { ...process.env, OS_RELEASE_FILE: toPosixPath(osRel) },
      });
      assert.equal(res.status, 0, `${c.osId}/${c.arch} failed: ${res.stderr}`);
      assert.match(res.stdout, new RegExp(`Paket: ${c.pkg.replace(/\./g, '\\.')}`));
      assert.match(res.stdout, new RegExp(`Erwartete SHA-256: ${SHA256_MAP[c.pkg]}`));
    }
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('5. Checksum mismatch aborts immediately before apt-get/dpkg/rustdesk', { skip: SKIP }, () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'rd-badsha-'));
  try {
    const envCtx = createMockEnv(tmpRoot, { badSha256: true });
    const pkgPath = path.join(envCtx.binDir, 'rustdesk-1.5.3-x86_64.deb');
    fs.writeFileSync(pkgPath, 'TAMPERED_BINARY', 'utf8');
    const outFile = path.join(tmpRoot, 'new-device.txt');

    const res = runWithMockPath(
      MAIN_SCRIPT,
      ['--bin-dir', toPosixPath(envCtx.binDir), '--output', toPosixPath(outFile)],
      envCtx.mockBin,
      {
        RUSTDESK_SKIP_ROOT_CHECK: '1',
        OS_RELEASE_FILE: toPosixPath(envCtx.osReleaseFile),
      },
    );

    assert.notEqual(res.status, 0);
    assert.match(res.stderr, /Pruefsumme/);
    assert.equal(fs.existsSync(outFile), false);

    const logs = readLogLines(envCtx.logFile);
    assert.equal(logs.some((l) => /^(apt-get|dpkg|rustdesk|systemctl)\b/.test(l)), false, `Unexpected tool calls: ${logs}`);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('6. Full mock runs (workstation vs server), unique 20-char passwords, chmod 600, and readback-mismatch abort', { skip: SKIP_MOCK_PRECEDENCE }, () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'rd-full-'));
  try {
    // 6a. Workstation run
    const workRoot = path.join(tmpRoot, 'work');
    const workCtx = createMockEnv(workRoot, { osReleaseId: 'ubuntu', arch: 'x86_64' });
    fs.writeFileSync(path.join(workCtx.binDir, 'rustdesk-1.5.3-x86_64.deb'), 'VALID_DEB', 'utf8');
    const workOut = path.join(workRoot, 'new-device.txt');

    const workRes = runWithMockPath(
      MAIN_SCRIPT,
      ['--type', 'workstation', '--bin-dir', toPosixPath(workCtx.binDir), '--output', toPosixPath(workOut)],
      workCtx.mockBin,
      {
        RUSTDESK_SKIP_ROOT_CHECK: '1',
        OS_RELEASE_FILE: toPosixPath(workCtx.osReleaseFile),
      },
    );
    assert.equal(workRes.status, 0, workRes.stderr);
    const workLogs = readLogLines(workCtx.logFile);
    assert.ok(workLogs.some((l) => l.startsWith('apt-get install -y ')));
    assert.ok(workLogs.includes('systemctl enable --now rustdesk.service'));
    assert.ok(workLogs.some((l) => l.startsWith('chmod 600 ')));

    const workOpts = fs.readFileSync(workCtx.optionsFile, 'utf8');
    assert.match(workOpts, new RegExp(`^custom-rendezvous-server=${DEFAULT_SERVER.replace(/\./g, '\\.')}$`, 'm'));
    assert.match(workOpts, /^approve-mode=click$/m);
    assert.match(workOpts, /^verification-method=use-permanent-password$/m);
    assert.match(workOpts, /^enable-lan-discovery=N$/m);
    assert.match(workOpts, /^direct-server=N$/m);
    assert.match(workOpts, /^allow-remote-config-modification=N$/m);
    assert.match(workOpts, /^allow-auto-disconnect=Y$/m);
    assert.equal(/^allow-linux-headless=/m.test(workOpts), false);

    const pw1 = fs.readFileSync(workCtx.passwordFile, 'utf8');
    assert.match(pw1, /^[ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789]{20}$/);

    const workReport = fs.readFileSync(workOut, 'utf8');
    assert.match(workReport, /^RustDesk-ID: 123456789$/m);
    assert.match(workReport, /^Geraetetyp: Workstation$/m);
    assert.match(workReport, new RegExp(`^Passwort: ${pw1}$`, 'm'));
    assert.match(workReport, new RegExp(`^Server: ${DEFAULT_SERVER.replace(/\./g, '\\.')}$`, 'm'));

    if (process.platform !== 'win32') {
      assert.equal(fs.statSync(workOut).mode & 0o777, 0o600);
    }

    // 6b. Server run
    const srvRoot = path.join(tmpRoot, 'srv');
    const srvCtx = createMockEnv(srvRoot, { osReleaseId: 'ubuntu', arch: 'x86_64' });
    fs.writeFileSync(path.join(srvCtx.binDir, 'rustdesk-1.5.3-x86_64.deb'), 'VALID_DEB', 'utf8');
    const srvOut = path.join(srvRoot, 'new-device.txt');

    const srvRes = runWithMockPath(
      MAIN_SCRIPT,
      ['--type', 'server', '--bin-dir', toPosixPath(srvCtx.binDir), '--output', toPosixPath(srvOut)],
      srvCtx.mockBin,
      {
        RUSTDESK_SKIP_ROOT_CHECK: '1',
        OS_RELEASE_FILE: toPosixPath(srvCtx.osReleaseFile),
        XDG_SESSION_TYPE: 'x11',
      },
    );
    assert.equal(srvRes.status, 0, srvRes.stderr);
    const srvOpts = fs.readFileSync(srvCtx.optionsFile, 'utf8');
    assert.match(srvOpts, /^approve-mode=password$/m);
    assert.match(srvOpts, /^allow-linux-headless=Y$/m);
    assert.match(srvRes.stdout, /X11/);

    const pw2 = fs.readFileSync(srvCtx.passwordFile, 'utf8');
    assert.match(pw2, /^[ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789]{20}$/);
    assert.notEqual(pw1, pw2, 'Two independent runs must generate different 20-char passwords');

    const srvReport = fs.readFileSync(srvOut, 'utf8');
    assert.match(srvReport, /^Geraetetyp: Server$/m);

    // 6c. Readback-Mismatch-Abort
    const badRoot = path.join(tmpRoot, 'mismatch');
    const badCtx = createMockEnv(badRoot, { mismatchOption: 'enable-lan-discovery' });
    fs.writeFileSync(path.join(badCtx.binDir, 'rustdesk-1.5.3-x86_64.deb'), 'VALID_DEB', 'utf8');
    const badOut = path.join(badRoot, 'new-device.txt');

    const badRes = runWithMockPath(
      MAIN_SCRIPT,
      ['--bin-dir', toPosixPath(badCtx.binDir), '--output', toPosixPath(badOut)],
      badCtx.mockBin,
      {
        RUSTDESK_SKIP_ROOT_CHECK: '1',
        OS_RELEASE_FILE: toPosixPath(badCtx.osReleaseFile),
      },
    );
    assert.notEqual(badRes.status, 0);
    assert.match(badRes.stderr, /enable-lan-discovery.*WRONG_VALUE/);
    assert.equal(fs.existsSync(badOut), false);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('7. Idempotency: skips package download/install when rustdesk is already installed', { skip: SKIP }, () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'rd-idem-'));
  try {
    const ctx = createMockEnv(tmpRoot, { alreadyInstalled: true });
    const outFile = path.join(tmpRoot, 'new-device.txt');

    const res = runWithMockPath(
      MAIN_SCRIPT,
      ['--type', 'workstation', '--bin-dir', toPosixPath(ctx.binDir), '--output', toPosixPath(outFile)],
      ctx.mockBin,
      {
        RUSTDESK_SKIP_ROOT_CHECK: '1',
        OS_RELEASE_FILE: toPosixPath(ctx.osReleaseFile),
      },
    );
    assert.equal(res.status, 0, res.stderr);
    assert.match(res.stdout, /bereits installiert/);

    const logs = readLogLines(ctx.logFile);
    assert.equal(logs.some((l) => /^(curl|apt-get|dpkg|dnf|zypper|pacman)\b/.test(l)), false, `Package installer should be skipped: ${logs}`);
    assert.ok(logs.includes('systemctl enable --now rustdesk.service'));
    assert.ok(fs.existsSync(outFile));
    // A package without the addresses names none of them in the record.
    const report = fs.readFileSync(outFile, 'utf8');
    assert.equal(report.includes('API-Server:'), false);
    assert.equal(report.includes('Relay-Server:'), false);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('8. Wrapper scripts (--dry-run workstation/server) and self-recursion guard', { skip: SKIP }, () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'rd-wrap-'));
  try {
    const osRel = path.join(tmpRoot, 'os-release');
    fs.writeFileSync(osRel, 'ID=ubuntu\nID_LIKE=debian\n', 'utf8');

    const wRes = runBash([toPosixPath(WORKSTATION_WRAPPER), '--dry-run', '--arch', 'x86_64'], {
      env: { ...process.env, OS_RELEASE_FILE: toPosixPath(osRel) },
    });
    assert.equal(wRes.status, 0, wRes.stderr);
    assert.match(wRes.stdout, /approve-mode=click/);

    const sRes = runBash([toPosixPath(SERVER_WRAPPER), '--dry-run', '--arch', 'x86_64'], {
      env: { ...process.env, OS_RELEASE_FILE: toPosixPath(osRel) },
    });
    assert.equal(sRes.status, 0, sRes.stderr);
    assert.match(sRes.stdout, /approve-mode=password/);
    assert.match(sRes.stdout, /allow-linux-headless=Y/);

    const recWork = runBash([toPosixPath(WORKSTATION_WRAPPER), '--dry-run'], {
      env: { ...process.env, RUSTDESK_WRAPPER_ACTIVE: '1' },
    });
    assert.notEqual(recWork.status, 0);
    assert.match(recWork.stderr, /Selbst-Rekursion/);

    const recSrv = runBash([toPosixPath(SERVER_WRAPPER), '--dry-run'], {
      env: { ...process.env, RUSTDESK_WRAPPER_ACTIVE: '1' },
    });
    assert.notEqual(recSrv.status, 0);
    assert.match(recSrv.stderr, /Selbst-Rekursion/);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('9. The wrappers own the device type: a forwarded --type is refused before root is asked for', { skip: SKIP }, () => {
  // The installer takes the last --type on its command line. One that the workstation wrapper
  // forwards would turn the device into an unattended server. The installer and sudo are stubs
  // that record their call, so the refusal is seen without running anything for real.
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'rd-wrap-type-'));
  try {
    const calls = path.join(tmpRoot, 'calls.log');
    fs.writeFileSync(calls, '', 'utf8');
    const record = (name) => `#!/usr/bin/env bash
set -euo pipefail
printf '${name} %s\\n' "$*" >> "${toPosixPath(calls)}"
exit 0
`;
    const mockBin = path.join(tmpRoot, 'mock-bin');
    fs.mkdirSync(mockBin, { recursive: true });
    writeExecutableStub(mockBin, 'sudo', record('sudo'));
    writeExecutableStub(tmpRoot, 'install-rustdesk-linux.sh', record('target'));
    const wrappers = [
      { file: 'Install-RustDesk-Workstation-Linux.sh', own: 'workstation', other: 'server' },
      { file: 'Install-RustDesk-Server-Linux.sh', own: 'server', other: 'workstation' },
    ];
    for (const wrapper of wrappers) {
      fs.copyFileSync(path.join(PACKAGE_DIR, wrapper.file), path.join(tmpRoot, wrapper.file));
    }

    for (const wrapper of wrappers) {
      const wrapperPath = path.join(tmpRoot, wrapper.file);
      fs.writeFileSync(calls, '', 'utf8');
      for (const args of [['--type', wrapper.other], ['--dry-run', '--type', wrapper.other]]) {
        const res = runWithMockPath(wrapperPath, args, mockBin);
        assert.notEqual(res.status, 0, `${wrapper.file} ${args.join(' ')} must be refused`);
        assert.match(res.stderr, /ABGEBROCHEN: Dieser Wrapper legt den Typ .* fest/);
        assert.ok(res.stderr.includes(`install-rustdesk-linux.sh --type ${wrapper.other}`), `${wrapper.file} names the way to the other type`);
        assert.equal(fs.readFileSync(calls, 'utf8'), '', `${wrapper.file} ${args.join(' ')}: neither sudo nor the installer may run`);
      }

      // The documented call still passes its arguments through, behind the fixed type.
      const res = runWithMockPath(wrapperPath, ['--dry-run', '--distro', 'debian'], mockBin);
      assert.equal(res.status, 0, res.stderr);
      assert.equal(
        fs.readFileSync(calls, 'utf8').trim(),
        `target --type ${wrapper.own} --dry-run --distro debian`,
        `${wrapper.file} passes the arguments through behind its own type`,
      );
    }
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('10. The api and relay addresses are only accepted in the shapes the client can call', { skip: SKIP }, () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'rd-api-'));
  try {
    const osRel = path.join(tmpRoot, 'os-release');
    fs.writeFileSync(osRel, 'ID=ubuntu\nID_LIKE=debian\n', 'utf8');
    const baseEnv = { ...process.env, OS_RELEASE_FILE: toPosixPath(osRel) };
    const dryRun = (args) => runBash([toPosixPath(MAIN_SCRIPT), '--dry-run', '--arch', 'x86_64', ...args], { env: baseEnv });

    // The api address is the base of the heartbeat URL: a bare host or a http address builds
    // an address the client never calls, and the device would never reach the console.
    const badApi = [
      ['example.com', /Ungueltige API-Serveradresse/],
      ['http://example.com', /Ungueltige API-Serveradresse/],
    ];
    for (const [value, pattern] of badApi) {
      const res = dryRun(['--api-server', value]);
      assert.notEqual(res.status, 0, `--api-server ${value} must be refused`);
      assert.match(res.stderr, pattern);
    }

    // The relay takes a host or IP, never a scheme.
    const badRelay = [
      ['https://example.com', /Ungueltige Relay-Serveradresse/],
      ['exa mple', /Ungueltige Relay-Serveradresse/],
    ];
    for (const [value, pattern] of badRelay) {
      const res = dryRun(['--relay-server', value]);
      assert.notEqual(res.status, 0, `--relay-server ${value} must be refused`);
      assert.match(res.stderr, pattern);
    }

    // A full https address (also on IPv6) and a plain relay host pass the dry run.
    const good = dryRun(['--api-server', 'https://example.com:21114', '--relay-server', '192.0.2.20']);
    assert.equal(good.status, 0, good.stderr);
    assert.match(good.stdout, /\[Trockenlauf\] API-Server: https:\/\/example\.com:21114/);
    assert.match(good.stdout, /\[Trockenlauf\] Relay-Server: 192\.0\.2\.20/);

    const goodV6 = dryRun(['--api-server', 'https://[2001:db8::1]:21114', '--relay-server', '[2001:db8::1]:21117']);
    assert.equal(goodV6.status, 0, goodV6.stderr);
    assert.match(goodV6.stdout, /\[Trockenlauf\] API-Server: https:\/\/\[2001:db8::1\]:21114/);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('11. The api and relay addresses go in after the config step and reach report and readback', { skip: SKIP_MOCK_PRECEDENCE }, () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'rd-apifull-'));
  try {
    const ctx = createMockEnv(tmpRoot, { osReleaseId: 'ubuntu', arch: 'x86_64' });
    fs.writeFileSync(path.join(ctx.binDir, 'rustdesk-1.5.3-x86_64.deb'), 'VALID_DEB', 'utf8');
    const out = path.join(tmpRoot, 'new-device.txt');

    const res = runWithMockPath(
      MAIN_SCRIPT,
      ['--type', 'workstation', '--bin-dir', toPosixPath(ctx.binDir), '--output', toPosixPath(out)],
      ctx.mockBin,
      {
        RUSTDESK_SKIP_ROOT_CHECK: '1',
        OS_RELEASE_FILE: toPosixPath(ctx.osReleaseFile),
        RUSTDESK_API_SERVER: 'https://api.example.com',
        RUSTDESK_RELAY_SERVER: '192.0.2.20',
      },
    );
    assert.equal(res.status, 0, res.stderr);

    // --config writes all four server fields and clears the ones it does not carry, so the
    // api and relay calls must come after it: only then do both survive in the client.
    const logs = readLogLines(ctx.logFile);
    const configAt = logs.findIndex((l) => l.startsWith('rustdesk --config host='));
    const apiAt = logs.findIndex((l) => l.startsWith('rustdesk --option api-server https://api.example.com'));
    const relayAt = logs.findIndex((l) => l.startsWith('rustdesk --option relay-server 192.0.2.20'));
    assert.ok(configAt >= 0, 'the config call is logged');
    assert.ok(configAt < apiAt && configAt < relayAt, 'the api and relay calls follow the config call');

    const opts = fs.readFileSync(ctx.optionsFile, 'utf8');
    assert.match(opts, /^api-server=https:\/\/api\.example\.com$/m);
    assert.match(opts, /^relay-server=192\.0\.2\.20$/m);

    const report = fs.readFileSync(out, 'utf8');
    assert.match(report, /^API-Server: https:\/\/api\.example\.com$/m);
    // The record names the relay address as well: with a relay of its own it is the one address
    // nobody can read back from the device once the session does not come about.
    assert.match(report, /^Relay-Server: 192\.0\.2\.20$/m);
    assert.match(report, /^Eingerichtet: /m);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
