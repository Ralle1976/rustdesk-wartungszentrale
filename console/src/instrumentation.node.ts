import { writeSync } from 'node:fs';
import { readAddressTagKey } from './lib/addressTag';
import { readEnv } from './lib/env';
import { describeStartupFailure } from './lib/failure';
import { readConsole } from './lib/origin';
import { readZoneHosts } from './lib/zones';
import { fileAnchors } from './features/ledger/anchors';

// What a start needs: the variables of the application, read once, before anything is served. A missing or
// wrong variable ends the start with exit code 1: the container stops instead of answering 500 to everything.
// This file is for the Node.js runtime only (process.exit, and the anchor file through node:fs), so instrumentation.ts
// loads it from inside its Node.js branch: loaded there statically, it would be compiled for the Edge Runtime too.
export function checkStartup(
  exit: (code: number) => void = (code) => process.exit(code),
  write: (line: string) => void = (line) => writeSync(2, `${line}\n`),
): void {
  try {
    readEnv();
    readZoneHosts();
    readAddressTagKey();
    fileAnchors();
    // The console's own address (stage 2C): the check of the origin and the passkeys depend on it.
    readConsole();
  } catch (error) {
    // The line goes out synchronously: the process ends right after, and a write to a pipe need not be through by then.
    try {
      write(`startup failed: ${describeStartupFailure(error)}`);
    } finally {
      exit(1);
    }
  }
}
