#!/usr/bin/env node
/**
 * Runs the showcase spec with SHOWCASE=1. A wrapper because `SHOWCASE=1 playwright test` is shell syntax:
 * it works in bash and PowerShell, not in the cmd.exe that npm uses on Windows. This file sets the variable
 * in the child's environment instead, so `npm run showcase:shots` works the same everywhere.
 *
 * The console has to be built first (`npm run build`); the spec starts its own database and servers.
 */
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const CLI = fileURLToPath(new URL('../node_modules/@playwright/test/cli.js', import.meta.url));
const result = spawnSync(process.execPath, [CLI, 'test', 'e2e/10-showcase.spec.ts'], {
  stdio: 'inherit',
  env: { ...process.env, SHOWCASE: '1' },
  // The fleet wrapper of this machine hides child windows; the spec needs the normal behaviour.
  shell: false,
});
process.exit(result.status ?? 1);
