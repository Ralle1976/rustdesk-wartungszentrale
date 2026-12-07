import { describe, expect, it } from 'vitest';
import { describeFailure, describeStartupFailure } from './failure';

describe('describeFailure', () => {
  it('describeFailure_namesTheCodeAndNeverTheMessage', () => {
    expect(describeFailure(new RangeError('the message stays out'))).toBe('RangeError');
    expect(describeFailure('not an error')).toBe('string');
    // A code that is the name of a property of every object finds no meaning.
    expect(describeFailure(Object.assign(new Error('the message stays out'), { code: 'constructor' }))).toBe('Error (constructor)');
    expect(describeFailure(Object.assign(new Error('canceling statement'), { code: '55P03' }))).toBe(
      'Error (55P03), lock wait timed out, another process holds the ledger lock',
    );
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
