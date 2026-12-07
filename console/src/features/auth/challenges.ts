import { randomBytes } from 'node:crypto';

// bootstrap: the owner at the setup. invite: a person invited. recovery: the owner with a code.
export type ChallengeKind = 'login' | 'bootstrap' | 'invite' | 'recovery' | 'confirm';

// What a flow keeps between its two requests: the challenge the browser has to echo, and what the answer is for.
export type Challenge = {
  kind: ChallengeKind;
  challenge: string;
  personId: string | null;
  invitationId: string | null;
  recoveryCodeId: string | null;
};

// How long a person may take between the options and the answer.
export const CHALLENGE_MS = 5 * 60_000;

// The challenges of the flows in progress, in the memory of the process. They are single-use and short-lived. After a
// restart of the server a person who was signing in starts again, and nothing is lost. The id in the cookie of the flow
// is opaque; the challenge is read with the id alone.
export class Challenges {
  private readonly open = new Map<string, { flow: Challenge; expiresAt: number }>();
  private readonly now: () => number;

  constructor(now: () => number = Date.now) {
    this.now = now;
  }

  put(flow: Omit<Challenge, 'challenge'>, challenge: string): Challenge & { id: string } {
    const id = randomBytes(16).toString('hex');
    const stored: Challenge = { ...flow, challenge };
    this.open.set(id, { flow: stored, expiresAt: this.now() + CHALLENGE_MS });
    this.sweep();
    return { id, ...stored };
  }

  // Takes the challenge out: a second request with the same id finds nothing.
  take(id: string): Challenge | null {
    const entry = this.open.get(id);
    this.open.delete(id);
    return entry && entry.expiresAt > this.now() ? entry.flow : null;
  }

  // Forgets what expired: a flow that was started and never finished costs nothing for good.
  sweep(): void {
    const now = this.now();
    for (const [id, entry] of this.open) {
      if (entry.expiresAt <= now) this.open.delete(id);
    }
  }
}
