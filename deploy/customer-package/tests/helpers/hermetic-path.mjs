// The installer treats every `rustdesk` it can find as installed: it skips the package
// download and its checksum check and configures that binary (install-rustdesk-linux.sh,
// "RustDesk ist bereits installiert"). On a host with a real RustDesk a test run with
// root rights would reconfigure the real client, so the installer only sees a toolbox
// that links every program of the PATH except rustdesk.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const BUILD_TOOLBOX = [
  'toolbox="$1"; shift',
  'for dir in "$@"; do',
  '  [ -d "$dir" ] || continue',
  '  for file in "$dir"/*; do',
  '    name="${file##*/}"',
  '    [ -x "$file" ] && [ ! -d "$file" ] && [ "$name" != rustdesk ] || continue',
  '    [ -e "$toolbox/$name" ] || ln -s "$file" "$toolbox/$name" 2>/dev/null || true',
  '  done',
  'done',
].join('\n');

let toolbox = null;

function runBash(args, env) {
  return spawnSync('/usr/bin/env', ['bash', '-c', args.script, 'toolbox-builder', ...args.rest], { encoding: 'utf8', env });
}

// Windows keeps the host PATH: Git Bash finds no rustdesk there and cannot link cheaply.
export function pathWithoutRustdesk() {
  if (process.platform === 'win32') return null;
  if (toolbox !== null) return toolbox;

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rustdesk-test-toolbox-'));
  process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));
  const built = runBash({ script: BUILD_TOOLBOX, rest: [dir, ...process.env.PATH.split(path.delimiter)] }, process.env);
  if (built.status !== 0) {
    throw new Error(`Toolbox ohne rustdesk konnte nicht angelegt werden: ${built.stderr}`);
  }

  const env = { ...process.env, PATH: dir };
  const rustdesk = spawnSync('/usr/bin/env', ['bash', '-c', 'command -v rustdesk'], { encoding: 'utf8', env });
  const sha256sum = spawnSync('/usr/bin/env', ['bash', '-c', 'command -v sha256sum'], { encoding: 'utf8', env });
  if (rustdesk.status === 0 || sha256sum.status !== 0) {
    throw new Error('Die Toolbox muss sha256sum enthalten und darf rustdesk nicht enthalten.');
  }
  toolbox = dir;
  return toolbox;
}
