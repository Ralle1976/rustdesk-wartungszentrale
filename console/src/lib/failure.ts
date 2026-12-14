// The codes whose meaning is fixed, wherever they come from. 55P03 is what lock_timeout raises. The application
// sets lock_timeout around the lock of the appends (appendLedger, stage 2A, and anchor create) and around the lock
// of a person (persons/lock.ts), so the sentence names no lock in particular: the caller's line says which step
// timed out, and the operator reads the cause instead of looking a number up (decision 45).
// A Map, not an object: a code like constructor must find nothing.
const MEANINGS = new Map<string, string>([
  ['55P03', 'lock wait timed out, another process holds the lock this step needs'],
]);

// Name and code of an error, never its message: the message of a database error can quote what a device sent.
export function describeFailure(error: unknown): string {
  if (!(error instanceof Error)) return typeof error;
  const code = (error as { code?: unknown }).code;
  if (typeof code !== 'string' && typeof code !== 'number') return error.name;
  const meaning = MEANINGS.get(String(code));
  return `${error.name} (${code})${meaning ? `, ${meaning}` : ''}`;
}

// Startup and configuration readers throw plain Error with fixed texts naming the variable, never a value.
// Any other error falls back to describeFailure so no database or runtime detail leaks into the log.
export function describeStartupFailure(error: unknown): string {
  if (
    error instanceof Error &&
    error.constructor === Error &&
    (error as { code?: unknown }).code === undefined &&
    error.message !== ''
  ) {
    return error.message;
  }
  return describeFailure(error);
}
