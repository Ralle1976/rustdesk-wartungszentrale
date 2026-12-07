import { createHash, randomBytes } from 'node:crypto';

// A word or a code as a person types it: upper or lower case, with or without dashes and space.
export function normaliseSecret(text: string): string {
  return text.trim().toLowerCase().replace(/[\s-]/g, '');
}

// The hash that is stored for a word or a code. Only hashes are stored, never the secret.
export function hashSecret(text: string): string {
  return createHash('sha256').update(normaliseSecret(text), 'utf8').digest('hex');
}

// Random bytes as hex characters in groups with dashes: a person can read and type them without mistaking one for another.
function grouped(bytes: number, group: number): string {
  const hex = randomBytes(bytes).toString('hex');
  return Array.from({ length: Math.ceil(hex.length / group) }, (_part, index) => hex.slice(index * group, (index + 1) * group)).join('-');
}

// 80 bits. The word of the setup and of an invitation: it lasts fifteen minutes and can be used once.
export const newWord = (): string => grouped(10, 5);

// 128 bits: a recovery code.
export const newCode = (): string => grouped(16, 8);

export const RECOVERY_CODES = 10;
export const WORD_MS = 15 * 60_000;
