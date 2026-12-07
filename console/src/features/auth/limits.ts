import { RateLimiterMemory, RateLimiterRes } from 'rate-limiter-flexible';
import { RateLimited } from '../devices/limit';

type Limit = { points: number; duration: number };

// Signing in, the word of the setup and of an invitation, and a recovery code are tried by whoever likes. The state
// lives in the process, like the limits of the device interface, and is gone after a restart.
//   login: 10 a minute per address. A person signs in a few times a day.
//   word: 20 in 10 minutes per address. A word lasts fifteen minutes and can be used once.
//   recovery: 5 in 15 minutes per address, and 50 in the whole process. Ten codes of 128 bits cannot be guessed; the
//   limit keeps a flood from reaching the database all the same (NIST SP 800-63B-4: limited attempts).
// Every budget has its second, process-wide counter. The address of a request comes from a header that the proxy
// sets, and the console cannot tell a forged one from a real one; without the second counter a caller that writes a
// new address into the header would have a new budget every time. The second counter bounds the flood that reaches
// the database, whatever the header says.
export const LOGIN_LIMITS = {
  login: { points: 10, duration: 60 },
  loginAll: { points: 100, duration: 60 },
  word: { points: 20, duration: 600 },
  wordAll: { points: 200, duration: 600 },
  recovery: { points: 5, duration: 900 },
  recoveryAll: { points: 50, duration: 900 },
} satisfies Record<string, Limit>;

type Budget = keyof typeof LOGIN_LIMITS;

// The same reading of the library as in the limits of the device interface: it rejects with its result, not with an Error.
const consume = async (limiter: RateLimiterMemory, key: string): Promise<void> => {
  try {
    await limiter.consume(key);
  } catch (error) {
    if (error instanceof RateLimiterRes) throw new RateLimited(Math.max(1, Math.ceil(error.msBeforeNext / 1000)));
    throw error;
  }
};

export class LoginLimits {
  private readonly limiter: Record<Budget, RateLimiterMemory>;

  // Smaller numbers for tests.
  constructor(limits: Partial<Record<Budget, Limit>> = {}) {
    this.limiter = Object.fromEntries(
      (Object.keys(LOGIN_LIMITS) as Budget[]).map((budget) => [
        budget, new RateLimiterMemory({ ...LOGIN_LIMITS[budget], ...limits[budget], keyPrefix: budget }),
      ]),
    ) as Record<Budget, RateLimiterMemory>;
  }

  // Every call of the two routes of a sign-in, of an address.
  async admitLogin(address: string): Promise<void> {
    await consume(this.limiter.login, address);
    await consume(this.limiter.loginAll, 'all');
  }

  // Every try of a word of the setup or of an invitation.
  async admitWord(address: string): Promise<void> {
    await consume(this.limiter.word, address);
    await consume(this.limiter.wordAll, 'all');
  }

  // A recovery code: the address first, then the whole process.
  async admitRecovery(address: string): Promise<void> {
    await consume(this.limiter.recovery, address);
    await consume(this.limiter.recoveryAll, 'all');
  }
}
