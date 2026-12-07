import { afterEach, describe, expect, it, vi } from 'vitest';
import { LoginLimits } from './limits';

afterEach(() => vi.useRealTimers());

describe('LoginLimits', () => {
  it('admitLogin_refusesAboveTheLimitOfAnAddress', async () => {
    const limits = new LoginLimits({ login: { points: 2, duration: 60 } });
    await limits.admitLogin('203.0.113.1');
    await limits.admitLogin('203.0.113.1');
    await expect(limits.admitLogin('203.0.113.1')).rejects.toThrow('rate limited');
    // Another address has a budget of its own.
    await expect(limits.admitLogin('203.0.113.2')).resolves.toBeUndefined();
  });

  it('admitWord_isABudgetOfItsOwn', async () => {
    const limits = new LoginLimits({ login: { points: 1, duration: 60 }, word: { points: 1, duration: 60 } });
    await limits.admitLogin('203.0.113.1');
    await expect(limits.admitWord('203.0.113.1')).resolves.toBeUndefined();
    await expect(limits.admitWord('203.0.113.1')).rejects.toThrow('rate limited');
  });

  it('admitRecovery_countsTheAddressAndTheWholeProcess', async () => {
    const limits = new LoginLimits({ recovery: { points: 1, duration: 900 }, recoveryAll: { points: 2, duration: 900 } });
    await limits.admitRecovery('203.0.113.1');
    await expect(limits.admitRecovery('203.0.113.1')).rejects.toThrow('rate limited');
    await limits.admitRecovery('203.0.113.2');
    // The address is new, the process is not.
    await expect(limits.admitRecovery('203.0.113.3')).rejects.toThrow('rate limited');
  });

  it('admitLogin_countsTheAddressAndTheWholeProcess', async () => {
    // The address of a request comes from a header. A caller that writes a new address into
    // it would have a new budget every time; the counter of the whole process bounds that.
    const limits = new LoginLimits({ login: { points: 10, duration: 60 }, loginAll: { points: 3, duration: 60 } });
    await limits.admitLogin('203.0.113.1');
    await limits.admitLogin('203.0.113.2');
    await limits.admitLogin('203.0.113.3');
    await expect(limits.admitLogin('203.0.113.4')).rejects.toThrow('rate limited');
  });

  it('admitWord_countsTheAddressAndTheWholeProcess', async () => {
    const limits = new LoginLimits({ word: { points: 10, duration: 600 }, wordAll: { points: 2, duration: 600 } });
    await limits.admitWord('203.0.113.1');
    await limits.admitWord('203.0.113.2');
    await expect(limits.admitWord('203.0.113.3')).rejects.toThrow('rate limited');
  });

  it('admitLogin_releasesAfterTheWindow', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const limits = new LoginLimits({ login: { points: 1, duration: 60 } });
    await limits.admitLogin('203.0.113.1');
    await expect(limits.admitLogin('203.0.113.1')).rejects.toThrow('rate limited');
    vi.setSystemTime(Date.now() + 61_000);
    await expect(limits.admitLogin('203.0.113.1')).resolves.toBeUndefined();
  });
});
