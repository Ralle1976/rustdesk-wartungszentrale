// The codes whose meaning is fixed, wherever they come from. 55P03 is what lock_timeout raises. The application
// sets lock_timeout around the lock of the appends (appendLedger, stage 2A, and anchor create) and around the lock
// of a person (persons/lock.ts), so the sentence names no lock in particular: the caller's line says which step
// timed out, and the operator reads the cause instead of looking a number up (decision 45).
// A Map, not an object: a code like constructor must find nothing.
const MEANINGS = new Map<string, string>([
  ['55P03', 'lock wait timed out, another process holds the lock this step needs'],
]);

// The code of the database behind an error. The pg pool hands it over as it is. A raw query of Prisma arrives
// wrapped instead: a PrismaClientKnownRequestError with the code P2010 ("Raw query failed") whose meta keeps the
// code of the database. The lock of a person takes that way (persons/lock.ts).
const sqlStateOf = (error: object): string | undefined => {
  const { code, meta } = error as {
    code?: unknown;
    meta?: { driverAdapterError?: { cause?: { originalCode?: unknown } } };
  };
  const behind = code === 'P2010' ? meta?.driverAdapterError?.cause?.originalCode : code;
  return typeof behind === 'string' || typeof behind === 'number' ? String(behind) : undefined;
};

// Whether a wait for a database lock ran out of time (lock_timeout), in either shape.
export function isLockWaitTimeout(error: unknown): boolean {
  return typeof error === 'object' && error !== null && sqlStateOf(error) === '55P03';
}

// Name and code of an error, never its message: the message of a database error can quote what a device sent.
export function describeFailure(error: unknown): string {
  if (!(error instanceof Error)) return typeof error;
  const code = (error as { code?: unknown }).code;
  if (typeof code !== 'string' && typeof code !== 'number') return error.name;
  const sqlState = sqlStateOf(error);
  const meaning = sqlState ? MEANINGS.get(sqlState) : undefined;
  // A wrapped error names both codes: the one Prisma answers with and the one of the database behind it.
  const named = sqlState && sqlState !== String(code) ? `${code}, ${sqlState}` : String(code);
  return `${error.name} (${named})${meaning ? `, ${meaning}` : ''}`;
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
