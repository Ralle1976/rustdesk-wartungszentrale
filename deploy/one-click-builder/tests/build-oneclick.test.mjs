import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  buildOneClickSuite,
  findPackagedBinaries,
  RUSTDESK_SHA256,
  validateOperatorInputs,
} from '../build-oneclick.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const REPO_ROOT = resolve(__dirname, '..', '..', '..');

const VALID_KEY = 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=';

test('1. validateOperatorInputs accepts valid inputs and rejects placeholders/injections', () => {
  const ok = validateOperatorInputs({
    server: 'wartung.example.com:21126',
    relay: 'wartung.example.com:21127',
    apiServer: 'https://intern-api.example.com',
    key: VALID_KEY,
    operator: 'Support Team',
    enrollmentUrl: 'https://console.example.com/api/enroll',
  });
  assert.equal(ok.server, 'wartung.example.com:21126');
  assert.equal(ok.relay, 'wartung.example.com:21127');
  assert.equal(ok.apiServer, 'https://intern-api.example.com');
  assert.equal(ok.key, VALID_KEY);

  assert.throws(() => validateOperatorInputs({ server: '__RUSTDESK_SERVER__', key: VALID_KEY }));
  assert.throws(() => validateOperatorInputs({ server: 'bad,key=hack', key: VALID_KEY }));
  assert.throws(() =>
    validateOperatorInputs({ server: 'wartung.example.com', key: VALID_KEY, apiServer: 'http://plain.example.com' }),
  );
  assert.throws(() => validateOperatorInputs({ server: 'wartung.example.com', key: 'short' }));
  assert.throws(() =>
    validateOperatorInputs({
      server: 'wartung.example.com',
      key: VALID_KEY,
      enrollmentUrl: 'http://plain.example.com/enroll',
    }),
  );
});

test('2. buildOneClickSuite dry-run rejects tampered embedded binary SHA-256', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'wz-builder-test-'));
  try {
    const fakeBinDir = join(tmp, 'build');
    mkdirSync(fakeBinDir, { recursive: true });
    writeFileSync(join(fakeBinDir, 'wartung-pack.exe'), 'stub');
    writeFileSync(join(fakeBinDir, 'Wartung-Spontan.exe'), 'stub');
    writeFileSync(join(fakeBinDir, 'Wartung-Festzugang-Setup.exe'), 'stub');

    const badRustdesk = join(tmp, 'rustdesk-bad.exe');
    writeFileSync(badRustdesk, 'tampered payload');

    assert.throws(
      () =>
        buildOneClickSuite({
          server: 'wartung.example.com',
          key: VALID_KEY,
          buildDir: fakeBinDir,
          embedBinary: badRustdesk,
          dryRun: true,
        }),
      new RegExp(RUSTDESK_SHA256),
    );

    const dry = buildOneClickSuite({
      server: 'wartung.example.com',
      key: VALID_KEY,
      buildDir: fakeBinDir,
      dryRun: true,
    });
    assert.equal(dry.ok, true);
    assert.equal(dry.dryRun, true);
    assert.equal(dry.outputs.length, 3);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('3. findPackagedBinaries discovers compiled artifacts when present', () => {
  const compiledDir = join(REPO_ROOT, 'build', 'one-click');
  let compiled = false;
  try {
    findPackagedBinaries(compiledDir);
    compiled = true;
  } catch {
    compiled = false;
  }
  if (!compiled) {
    return;
  }

  const outDir = mkdtempSync(join(tmpdir(), 'wz-builder-real-'));
  try {
    const res = buildOneClickSuite({
      server: 'wartung.example.com',
      key: VALID_KEY,
      operator: 'Example IT',
      buildDir: compiledDir,
      outDir,
    });
    assert.equal(res.ok, true);
    assert.equal(res.artifacts.length, 3);
    assert.equal(existsSync(res.sumsPath), true);
    const sums = readFileSync(res.sumsPath, 'utf8');
    assert.match(sums, /Wartung-Spontan\.exe/);
    assert.match(sums, /Wartung-Festzugang-Arbeitsplatz\.exe/);
    assert.match(sums, /Wartung-Festzugang-Server\.exe/);
  } finally {
    rmSync(outDir, { recursive: true, force: true });
  }
});
