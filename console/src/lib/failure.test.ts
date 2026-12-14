import { describe, expect, it } from 'vitest';
import { describeFailure, describeStartupFailure, isLockWaitTimeout } from './failure';

// A raw query of Prisma through its driver adapter hands a database error over wrapped like this. The shape is
// measured against the real client in features/persons/stateLock.db.test.ts.
const wrapped = (originalCode: string) =>
  Object.assign(new Error('Invalid `prisma.$queryRaw()` invocation: Raw query failed.'), {
    name: 'PrismaClientKnownRequestError',
    code: 'P2010',
    meta: { driverAdapterError: { name: 'DriverAdapterError', cause: { originalCode, kind: 'postgres', code: originalCode } } },
  });

describe('describeFailure', () => {
  it('describeFailure_namesTheCodeAndNeverTheMessage', () => {
    expect(describeFailure(new RangeError('the message stays out'))).toBe('RangeError');
    expect(describeFailure('not an error')).toBe('string');
    // A code that is the name of a property of every object finds no meaning.
    expect(describeFailure(Object.assign(new Error('the message stays out'), { code: 'constructor' }))).toBe('Error (constructor)');
    // The lock of the appends or the lock of a person: the sentence names no lock in particular, the line around it does.
    expect(describeFailure(Object.assign(new Error('canceling statement'), { code: '55P03' }))).toBe(
      'Error (55P03), lock wait timed out, another process holds the lock this step needs',
    );
  });

  it('describeFailure_namesTheCodeOfTheDatabaseBehindAWrappedError', () => {
    // The wait for the lock of a person runs out of time: Prisma answers P2010, the database said 55P03.
    expect(describeFailure(wrapped('55P03'))).toBe(
      'PrismaClientKnownRequestError (P2010, 55P03), lock wait timed out, another process holds the lock this step needs',
    );
    // Any other refusal of the database: both codes, and the message stays out as ever.
    expect(describeFailure(wrapped('23505'))).toBe('PrismaClientKnownRequestError (P2010, 23505)');
    expect(describeFailure(wrapped('23505'))).not.toContain('Raw query');
  });
});

describe('isLockWaitTimeout', () => {
  it('isLockWaitTimeout_knowsBothShapesOfTheTimeout', () => {
    expect(isLockWaitTimeout(Object.assign(new Error('canceling statement due to lock timeout'), { code: '55P03' }))).toBe(true);
    expect(isLockWaitTimeout(wrapped('55P03'))).toBe(true);
    expect(isLockWaitTimeout(wrapped('23505'))).toBe(false);
    expect(isLockWaitTimeout(new Error('canceling statement'))).toBe(false);
    expect(isLockWaitTimeout(null)).toBe(false);
  });
});

describe('describeStartupFailure', () => {
  it('describeStartupFailure_keepsPlainReaderMessagesAndMasksOtherErrors', () => {
    expect(describeStartupFailure(new Error('Missing environment variable DEVICE_ZONES'))).toBe(
      'Missing environment variable DEVICE_ZONES',
    );
    expect(describeStartupFailure(Object.assign(new Error('secret db url'), { code: 'ECONNREFUSED' }))).toBe('Error (ECONNREFUSED)');
    expect(describeStartupFailure(new TypeError('unexpected type'))).toBe('TypeError');
  });
});
