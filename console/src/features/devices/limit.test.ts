import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LIMITS, RateLimited, RateLimits } from './limit';

beforeEach(() => {
  // Only the clock is replaced: the limiter resets a key when its window has passed, it does not wait for a timer.
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-25T12:00:00.000Z'));
});

afterEach(() => {
  vi.useRealTimers();
});

const refused = async (call: Promise<void>): Promise<unknown> => {
  try {
    await call;
  } catch (error) {
    return error;
  }
  return 'not refused';
};

describe('LIMITS', () => {
  it('LIMITS_areTheNumbersOfThePlan', () => {
    // Every other test here overrides the budgets with small ones: a wrong digit would fail none of them.
    expect(LIMITS).toEqual({
      address: { points: 12_000, duration: 60 }, device: { points: 600, duration: 60 }, registration: { points: 120, duration: 600 },
      newDevices: { points: 3_600, duration: 3_600 }, deviceLedger: { points: 600, duration: 60 }, ledger: { points: 60_000, duration: 60 },
    });
  });
});

describe('RateLimits', () => {
  it('admitDevice_refusesAboveTheLimit', async () => {
    const limits = new RateLimits({ device: { points: 2, duration: 60 } });
    await limits.admitDevice('kunden', '1', 'u');
    await limits.admitDevice('kunden', '1', 'u');
    const error = await refused(limits.admitDevice('kunden', '1', 'u'));
    expect(error).toBeInstanceOf(RateLimited);
    expect((error as RateLimited).retryAfterSeconds).toBe(60);
  });

  it('admitDevice_keepsDevicesZonesAndUuidsApart', async () => {
    const limits = new RateLimits({ device: { points: 1, duration: 60 } });
    await limits.admitDevice('kunden', '1', 'u');
    await limits.admitDevice('kunden', '2', 'u');
    // The same device in another zone is another device as well.
    await limits.admitDevice('intern', '1', 'u');
    expect(await refused(limits.admitDevice('kunden', '1', 'u'))).toBeInstanceOf(RateLimited);
    // The same ID with another UUID is another device: its one point is still there.
    await expect(limits.admitDevice('kunden', '1', 'v')).resolves.toBeUndefined();
  });

  it('admitDevice_releasesAfterTheWindow', async () => {
    const limits = new RateLimits({ device: { points: 1, duration: 60 } });
    await limits.admitDevice('kunden', '1', 'u');
    expect(await refused(limits.admitDevice('kunden', '1', 'u'))).toBeInstanceOf(RateLimited);
    vi.setSystemTime(new Date('2026-11-25T12:01:00.000Z'));
    await expect(limits.admitDevice('kunden', '1', 'u')).resolves.toBeUndefined();
  });

  it('admitDevice_aRefusalDoesNotProlongTheWindow', async () => {
    const limits = new RateLimits({ device: { points: 1, duration: 60 } });
    await limits.admitDevice('kunden', '1', 'u');
    // Refused twice before the window ends: a refusal must not move the end of the window.
    vi.setSystemTime(new Date('2026-11-25T12:00:30.000Z'));
    expect(await refused(limits.admitDevice('kunden', '1', 'u'))).toBeInstanceOf(RateLimited);
    vi.setSystemTime(new Date('2026-11-25T12:00:59.000Z'));
    expect(await refused(limits.admitDevice('kunden', '1', 'u'))).toBeInstanceOf(RateLimited);
    vi.setSystemTime(new Date('2026-11-25T12:01:00.000Z'));
    await expect(limits.admitDevice('kunden', '1', 'u')).resolves.toBeUndefined();
  });

  it('admitAddressAndRegistration_areSeparateBudgets', async () => {
    const limits = new RateLimits({ address: { points: 1, duration: 60 }, registration: { points: 1, duration: 600 } });
    await limits.admitAddress('203.0.113.10');
    await limits.admitRegistration('203.0.113.10');
    expect(await refused(limits.admitAddress('203.0.113.10'))).toBeInstanceOf(RateLimited);
    expect(await refused(limits.admitRegistration('203.0.113.10'))).toBeInstanceOf(RateLimited);
    await limits.admitAddress('198.51.100.7');
  });

  it('admitRegistration_countsTheAddressAndTheWholeProcess', async () => {
    const limits = new RateLimits({ registration: { points: 1, duration: 600 }, newDevices: { points: 2, duration: 3_600 } });
    await limits.admitRegistration('203.0.113.10');
    // The address has used its budget.
    expect(await refused(limits.admitRegistration('203.0.113.10'))).toBeInstanceOf(RateLimited);
    await limits.admitRegistration('198.51.100.7');
    // Two addresses have registered: the budget of the whole process is used up, whatever address comes next.
    const error = await refused(limits.admitRegistration('192.0.2.1'));
    expect(error).toBeInstanceOf(RateLimited);
    expect((error as RateLimited).retryAfterSeconds).toBe(3_600);
  });

  it('admitAppend_isOneBudgetForTheWholeProcess', async () => {
    // Three devices, each below the budget of its own: the third append is refused by the budget of the process.
    const limits = new RateLimits({ ledger: { points: 2, duration: 60 } });
    await limits.admitAppend('kunden', '1', 'u');
    await limits.admitAppend('kunden', '2', 'u');
    expect(await refused(limits.admitAppend('intern', '3', 'w'))).toBeInstanceOf(RateLimited);
  });

  it('admitAppend_countsTheDeviceAndTheProcessApart', async () => {
    const limits = new RateLimits({ deviceLedger: { points: 1, duration: 60 }, ledger: { points: 2, duration: 60 } });
    await limits.admitAppend('kunden', '1', 'u');
    // The device has used its own budget: refused, and the refusal costs the process nothing.
    expect(await refused(limits.admitAppend('kunden', '1', 'u'))).toBeInstanceOf(RateLimited);
    await limits.admitAppend('kunden', '2', 'u');
    expect(await refused(limits.admitAppend('kunden', '2', 'u'))).toBeInstanceOf(RateLimited);
    // Two appends have reached the process: its budget is used up, whatever device comes next.
    expect(await refused(limits.admitAppend('intern', '3', 'w'))).toBeInstanceOf(RateLimited);
  });

  it('admitAppend_keepsDevicesZonesAndUuidsApart', async () => {
    const limits = new RateLimits({ deviceLedger: { points: 1, duration: 60 } });
    await limits.admitAppend('kunden', '1', 'u');
    expect(await refused(limits.admitAppend('kunden', '1', 'u'))).toBeInstanceOf(RateLimited);
    // The same key as for the messages of a device: another UUID, another ID or another zone is another budget.
    await limits.admitAppend('kunden', '1', 'v');
    await limits.admitAppend('kunden', '2', 'u');
    await limits.admitAppend('intern', '1', 'u');
  });
});
