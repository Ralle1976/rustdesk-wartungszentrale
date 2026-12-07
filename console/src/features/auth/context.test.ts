import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { context } from './context';

afterEach(() => {
  delete process.env.APP_DATABASE_URL;
  delete process.env.ANCHOR_FILE;
  delete process.env.CONSOLE_ORIGIN;
});

// No database is needed here: each variable is missing in turn, and the set is made afresh on every call.
it('context_triesAgainAfterAFailedStart', async () => {
  delete process.env.APP_DATABASE_URL;
  delete process.env.ANCHOR_FILE;
  delete process.env.CONSOLE_ORIGIN;
  await expect(context()).rejects.toThrow();
  // The next call starts over instead of answering from the rejection for as long as the process runs.
  process.env.APP_DATABASE_URL = 'postgresql://wartung_app:x@127.0.0.1:54329/wartung';
  await expect(context()).rejects.toThrow('ANCHOR_FILE');
  process.env.ANCHOR_FILE = join(tmpdir(), 'wartungszentrale-context-ankers.jsonl');
  await expect(context()).rejects.toThrow('CONSOLE_ORIGIN');
});
