import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Anchor } from './anchor';
import { GENESIS_HASH } from './chain';
import { describeFailure } from '../../lib/failure';
import { AnchorFileError, FileAnchors, fileAnchors } from './anchors';

let dir: string;
let path: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'wartungszentrale-ankers-'));
  path = join(dir, 'ankers.jsonl');
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

// An anchor as createAnchor() returns it. The hash is any value of the right form here, not the hash of a chain.
const at = (seq: bigint): Anchor => ({
  seq, hash: createHash('sha256').update(seq.toString()).digest('hex'), count: Number(seq), createdAt: '2026-11-25T12:00:00.000Z',
});

const messageOf = (source: Partial<NodeJS.ProcessEnv>): string => {
  try {
    fileAnchors(source);
  } catch (error) {
    return (error as Error).message;
  }
  return '';
};

describe('FileAnchors', () => {
  it('newest_answersNullWithoutAFileAndForAnEmptyOne', async () => {
    expect(await new FileAnchors(path).newest()).toBeNull();
    await writeFile(path, '');
    expect(await new FileAnchors(path).newest()).toBeNull();
    // Nothing complete, as after a process that died while writing the first line: no anchor either.
    await writeFile(path, '{"seq":"3"');
    expect(await new FileAnchors(path).newest()).toBeNull();
  });

  it('append_thenNewestAnswersTheNewestLine', async () => {
    const anchors = new FileAnchors(path);
    await anchors.append(at(3n));
    await anchors.append(at(7n));
    expect(await anchors.newest()).toEqual(at(7n));
    // Appended to, never rewritten: the first line is still there, in front of the second.
    const lines = (await readFile(path, 'utf8')).split('\n');
    expect(lines).toHaveLength(3);
    expect(JSON.parse(lines[0]).seq).toBe('3');
  });

  it('newest_ignoresALineWithoutItsNewline', async () => {
    const first = JSON.stringify({ ...at(3n), seq: '3' });
    const half = JSON.stringify({ ...at(7n), seq: '7' }).slice(0, 20);
    // The second line was not completely written: it does not count.
    await writeFile(path, `${first}\n${half}`);
    expect(await new FileAnchors(path).newest()).toEqual(at(3n));
  });

  it('newest_refusesALastLineThatIsNoAnchor', async () => {
    // A source that fails stops the append (stage 2A): a damaged file must not read as "no anchor".
    await writeFile(path, `${JSON.stringify({ ...at(3n), seq: '3' })}\n{"seq":"drei"}\n`);
    await expect(new FileAnchors(path).newest()).rejects.toThrow(AnchorFileError);
    await writeFile(path, 'broken-line-secret\n');
    let caught: unknown;
    try {
      await new FileAnchors(path).newest();
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(AnchorFileError);
    expect(describeFailure(caught)).toBe('AnchorFileError');
    expect((caught as Error).message).not.toContain('broken-line-secret');
  });

  it('append_refusesToGlueOntoATornLine', async () => {
    const torn = `${JSON.stringify({ ...at(3n), seq: '3' })}\n{"seq":"7"`;
    await writeFile(path, torn);
    await expect(new FileAnchors(path).append(at(8n))).rejects.toThrow(AnchorFileError);
    expect(await readFile(path, 'utf8')).toBe(torn);
  });

  it('newest_keepsToTheRulesOfAnAnchor', async () => {
    // Of the shape of a line, but no anchor (isAnchor, stage 2A): the anchor on the empty chain has the hash of the
    // empty chain, and any other says as many entries as its number.
    await writeFile(path, `${JSON.stringify({ ...at(0n), seq: '0', hash: 'f'.repeat(64) })}\n`);
    await expect(new FileAnchors(path).newest()).rejects.toThrow('is no anchor');
    await writeFile(path, `${JSON.stringify({ ...at(3n), seq: '3', count: 2 })}\n`);
    await expect(new FileAnchors(path).newest()).rejects.toThrow('is no anchor');
    // The anchor the rollout makes on the empty chain passes.
    const empty = { seq: '0', hash: GENESIS_HASH, count: 0, createdAt: '2026-11-25T12:00:00.000Z' };
    await writeFile(path, `${JSON.stringify(empty)}\n`);
    expect(await new FileAnchors(path).newest()).toEqual({ seq: 0n, hash: GENESIS_HASH, count: 0, createdAt: empty.createdAt });
  });
});

describe('fileAnchors', () => {
  it('fileAnchors_readsThePathAndRefusesAMissingVariableOrDirectory', () => {
    const anchorPath = join(dir, 'ankers.jsonl');
    expect(fileAnchors({ ANCHOR_FILE: anchorPath }).path).toBe(anchorPath);
    expect(messageOf({})).toBe('Missing environment variable ANCHOR_FILE');
    expect(messageOf({ ANCHOR_FILE: 'ankers.jsonl' })).toBe('ANCHOR_FILE must be an absolute path');
    expect(messageOf({ ANCHOR_FILE: join(dir, 'missing', 'ankers.jsonl') })).toBe('ANCHOR_FILE directory does not exist');
  });
});
