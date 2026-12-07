// The bash.exe of the Git installation on this machine. The two default paths cover a Git
// in "C:\Program Files\Git"; a Git somewhere else is found through "where bash" or through
// the directory of the git.exe that "where git" names. null means: no bash here, and the
// tests that need one are skipped instead of failing the whole suite.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

export function resolveBash() {
  if (process.platform === 'win32') {
    const candidates = [
      process.env.GIT_BASH,
      'C:\\Program Files\\Git\\bin\\bash.exe',
      'C:\\Program Files\\Git\\usr\\bin\\bash.exe',
    ].filter(Boolean);
    for (const candidate of candidates) {
      if (fs.existsSync(candidate)) return { cmd: candidate, prefixArgs: [] };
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

// The skip reason for the tests that need a bash.exe.
export const SKIP = resolveBash() ? false : 'Kein bash.exe gefunden (Git Bash nicht installiert).';

// The path of a file in the POSIX form that bash understands.
export function toPosixPath(p) {
  if (process.platform !== 'win32') return p;
  return p.replace(/\\/g, '/').replace(/^([A-Za-z]):/, (_, drive) => `/${drive.toLowerCase()}`);
}
