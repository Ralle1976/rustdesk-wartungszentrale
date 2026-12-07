import { randomBytes } from 'node:crypto';

export type SsoTransaction = {
  state: string;
  nonce: string;
  codeVerifier: string;
  createdAt: number;
};

export const SSO_FLOW_TTL_MS = 5 * 60_000;
export const NONCE_REPLAY_TTL_MS = 15 * 60_000;
const MAX_OPEN_FLOWS = 2000;

// Short-lived, single-use OIDC transaction store with replay-nonce protection.
export class SsoStateStore {
  private readonly open = new Map<string, { tx: SsoTransaction; expiresAt: number }>();
  private readonly usedNonces = new Map<string, number>();
  private readonly now: () => number;

  constructor(now: () => number = Date.now) {
    this.now = now;
  }

  put(tx: Omit<SsoTransaction, 'createdAt'>): string {
    this.sweep();
    if (this.open.size >= MAX_OPEN_FLOWS) {
      const oldest = this.open.keys().next().value;
      if (oldest !== undefined) this.open.delete(oldest);
    }
    const id = randomBytes(16).toString('hex');
    const createdAt = this.now();
    this.open.set(id, { tx: { ...tx, createdAt }, expiresAt: createdAt + SSO_FLOW_TTL_MS });
    return id;
  }

  // Single-use retrieval: consuming deletes the transaction immediately.
  take(id: string): SsoTransaction | null {
    const entry = this.open.get(id);
    this.open.delete(id);
    if (!entry || entry.expiresAt <= this.now()) return null;
    return entry.tx;
  }

  // Marks a verified ID-token nonce as consumed; returns false if already seen (replay attack).
  consumeNonce(nonce: string): boolean {
    this.sweep();
    if (this.usedNonces.has(nonce)) return false;
    this.usedNonces.set(nonce, this.now() + NONCE_REPLAY_TTL_MS);
    return true;
  }

  sweep(): void {
    const now = this.now();
    for (const [id, entry] of this.open) {
      if (entry.expiresAt <= now) this.open.delete(id);
    }
    for (const [nonce, expiresAt] of this.usedNonces) {
      if (expiresAt <= now) this.usedNonces.delete(nonce);
    }
  }
}

const KEY = Symbol.for('wartungszentrale.ssoStore');
const holders = globalThis as unknown as Record<symbol, SsoStateStore | undefined>;

export function sharedSsoStore(): SsoStateStore {
  if (!holders[KEY]) holders[KEY] = new SsoStateStore();
  return holders[KEY];
}
