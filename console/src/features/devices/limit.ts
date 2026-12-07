import { RateLimiterMemory, RateLimiterRes } from 'rate-limiter-flexible';
import type { Zone } from '../../lib/zones';

type Limit = { points: number; duration: number };

// Per address, every request, valid or not: 600 devices behind one address, each in a session, send 12000 a minute.
//   It comes first and counts everything, so that a request refused right away has cost its point. The diagnostic
//   route /api/herkunft goes through it as well.
// Per device, valid messages only: a heartbeat every 3 seconds while a session runs, 20 a minute, plus a few reports.
//   600 is thirty times that and lets a burst through after a network came back.
// New devices, per address: a new row is the one lasting effect of the device interface. 120 in 10 minutes let
//   600 devices behind one address register within 50 minutes (they come back every 15 seconds) and keep one
//   address from filling the table: at most 17280 rows a day.
// New devices, whole process: 3600 an hour is six times a fleet of 600, however many addresses send.
// Ledger appends per device: who knows the ID and the UUID of one assigned device could otherwise use up the budget
//   of the process alone, and every other device would get 429 and lose sessions from the chain. 600 a minute is
//   what the limit per device lets through at most, so it is never in the way of a real device.
// Ledger appends, whole process: the chain cannot be deleted. 60000 a minute is 100 reports a minute for each
//   of 600 devices; it stays as the emergency brake.
export const LIMITS = {
  address: { points: 12_000, duration: 60 },
  device: { points: 600, duration: 60 },
  registration: { points: 120, duration: 600 },
  newDevices: { points: 3_600, duration: 3_600 },
  deviceLedger: { points: 600, duration: 60 },
  ledger: { points: 60_000, duration: 60 },
} satisfies Record<string, Limit>;

// The limiter refused; the next free point comes in retryAfterSeconds.
export class RateLimited extends Error {
  constructor(readonly retryAfterSeconds: number) {
    super('rate limited');
    this.name = 'RateLimited';
  }
}

const consume = async (limiter: RateLimiterMemory, key: string): Promise<void> => {
  try {
    await limiter.consume(key);
  } catch (error) {
    // The limiter rejects with its result object, not with an Error.
    if (error instanceof RateLimiterRes) throw new RateLimited(Math.max(1, Math.ceil(error.msBeforeNext / 1000)));
    throw error;
  }
};

type Budget = keyof typeof LIMITS;

// The key of a device, the same for both budgets per device.
const deviceKey = (zone: Zone, rustdeskId: string, uuid: string): string => `${zone}:${rustdeskId}:${uuid}`;

// The state lives in the process and is gone after a restart (stack facts, section 7).
export class RateLimits {
  private readonly limiter: Record<Budget, RateLimiterMemory>;

  // Smaller numbers for tests.
  constructor(limits: Partial<Record<Budget, Limit>> = {}) {
    this.limiter = Object.fromEntries(
      (Object.keys(LIMITS) as Budget[]).map((budget) => [budget, new RateLimiterMemory({ ...LIMITS[budget], ...limits[budget], keyPrefix: budget })]),
    ) as Record<Budget, RateLimiterMemory>;
  }

  // Counts every request of an address, valid or not.
  admitAddress(address: string): Promise<void> {
    return consume(this.limiter.address, address);
  }

  // One budget per device: zone, RustDesk ID and UUID. Only a message that passed the schema check comes here.
  admitDevice(zone: Zone, rustdeskId: string, uuid: string): Promise<void> {
    return consume(this.limiter.device, deviceKey(zone, rustdeskId, uuid));
  }

  // Both budgets only when a row really comes into being (see ensureDevice). The address first: its budget is the narrower one.
  async admitRegistration(address: string): Promise<void> {
    await consume(this.limiter.registration, address);
    await consume(this.limiter.newDevices, 'all');
  }

  // Both budgets only when an assigned device really appends (see the audit endpoints): first the one of the device,
  // the narrower one, then the one of the process.
  async admitAppend(zone: Zone, rustdeskId: string, uuid: string): Promise<void> {
    await consume(this.limiter.deviceLedger, deviceKey(zone, rustdeskId, uuid));
    await consume(this.limiter.ledger, 'all');
  }
}
