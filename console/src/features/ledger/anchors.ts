import { statSync } from 'node:fs';
import { open, readFile } from 'node:fs/promises';
import { dirname, isAbsolute } from 'node:path';
import { isAnchor, type Anchor } from './anchor';
import type { AnchorSource } from './ledger';

// Thrown when the anchor file is malformed or ends in an incomplete line. Its message never quotes file content or paths.
export class AnchorFileError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AnchorFileError';
  }
}

// A line of the file. seq is decimal text, because JSON has no bigint.
type Line = { seq: string; hash: string; count: number; createdAt: string };

const isLine = (value: unknown): value is Line => {
  if (typeof value !== 'object' || value === null) return false;
  const { seq, hash, count, createdAt } = value as Record<string, unknown>;
  return typeof seq === 'string' && /^\d+$/.test(seq) && typeof hash === 'string'
    && typeof count === 'number' && typeof createdAt === 'string';
};

// The anchor of a line, or null when the line is not one. isLine saw decimal text, so BigInt keeps every digit.
// isAnchor holds the rules of an anchor (stage 2A): the form of the hash, as many entries as the number, and the
// hash of the empty chain for the anchor on the empty chain.
const toAnchor = (value: unknown): Anchor | null => {
  if (!isLine(value)) return null;
  const anchor: Anchor = { seq: BigInt(value.seq), hash: value.hash, count: value.count, createdAt: value.createdAt };
  return isAnchor(anchor) ? anchor : null;
};

// The anchor file lies outside the database and is only ever appended to: one anchor per line, the newest last.
// A restored backup does not bring it back, so a chain that was rewound is still noticed (stage 2A, appendLedger).
// The application only reads it. anchor create (src/cli/anchor.ts) appends.
export class FileAnchors implements AnchorSource {
  constructor(readonly path: string) {}

  // The newest anchor is the last complete line with content. A line is complete with its newline: a process that
  // died while writing leaves a line without one, and that line does not count. No file, an empty one or one with
  // nothing complete but blank lines means no anchor; the ledger allows that on an empty chain only (stage 2A).
  // Anything else that is no anchor is a broken file, and a source that fails stops the append: a damaged file must
  // not read as "no anchor".
  async newest(): Promise<Anchor | null> {
    let text: string;
    try {
      text = await readFile(this.path, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw error;
    }
    const end = text.lastIndexOf('\n');
    const lines = end === -1 ? [] : text.slice(0, end).split('\n');
    const last = lines.findLast((line) => line.trim() !== '');
    if (last === undefined) return null;
    let value: unknown = null;
    try {
      value = JSON.parse(last);
    } catch {
      // Not JSON: no anchor, like a line that is JSON and no anchor.
    }
    const anchor = toAnchor(value);
    if (!anchor) throw new AnchorFileError('the last line of the anchor file is no anchor');
    return anchor;
  }

  // Appends one line; the newline ends it. The application runs as another user and has to read the file:
  // an anchor is no secret, it is the head of a chain.
  async append(anchor: Anchor): Promise<void> {
    let existing: string | null = null;
    try {
      existing = await readFile(this.path, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
    if (existing !== null && existing.length > 0 && !existing.endsWith('\n')) {
      throw new AnchorFileError('the anchor file does not end with a newline');
    }
    const handle = await open(this.path, 'a', 0o644);
    try {
      await handle.write(`${JSON.stringify({ ...anchor, seq: anchor.seq.toString() })}\n`);
    } finally {
      await handle.close();
    }
  }
}

// The source of the process, from ANCHOR_FILE. Called where the dependencies of the process are made, never while a
// module loads. The partial type, like in readZoneHosts: tests pass a few variables.
export function fileAnchors(source: Partial<NodeJS.ProcessEnv> = process.env): FileAnchors {
  const path = source.ANCHOR_FILE;
  if (!path) throw new Error('Missing environment variable ANCHOR_FILE');
  if (!isAbsolute(path)) throw new Error('ANCHOR_FILE must be an absolute path');
  let dirExists = false;
  try {
    dirExists = statSync(dirname(path)).isDirectory();
  } catch {
    dirExists = false;
  }
  if (!dirExists) throw new Error('ANCHOR_FILE directory does not exist');
  return new FileAnchors(path);
}
