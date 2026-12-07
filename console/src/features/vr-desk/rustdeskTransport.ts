import type { Command } from './commands';
import {
  MOUSE_TYPE_DOWN,
  MOUSE_TYPE_UP,
  toRustDeskEvents,
  type PeerPlatform,
  type RustDeskEvent,
} from './rustdeskProtocol';
import type { RustDeskWire } from './rustdeskWire';

export type { RustDeskWire } from './rustdeskWire';

export type TransportStatus = 'offline' | 'connecting' | 'online' | 'reconnecting';

// What the status bar shows: the state of the line and the numbers of the work.
export type TransportState = {
  status: TransportStatus;
  queued: number;
  dropped: number;
  sent: number;
  skipped: number;
  attempts: number;
  lastError: string | null;
};

export type RustDeskTransportOptions = {
  createWire: () => RustDeskWire;
  peerPlatform?: PeerPlatform;
  // How many events the line may hold while it is down. Beyond that the oldest goes.
  maxQueue?: number;
  // How long a waiting event may live. An old keystroke in a fresh session types nonsense into the far machine.
  maxAgeMs?: number;
  retryBaseMs?: number;
  retryMaxMs?: number;
  now?: () => number;
};

const DEFAULTS = { maxQueue: 256, maxAgeMs: 10_000, retryBaseMs: 500, retryMaxMs: 30_000 };

// A waiting event: the frame and the moment it was written.
type QueuedEvent = { event: RustDeskEvent; at: number };

// The transport of the desk: it holds the line to the far machine, it keeps the order of the events, and it never
// grows without bound. No timer runs while nothing happens, and after dispose nothing of this class is left.
export class RustDeskTransport {
  private readonly createWire: () => RustDeskWire;
  private readonly peerPlatform: PeerPlatform;
  private readonly maxQueue: number;
  private readonly maxAgeMs: number;
  private readonly retryBaseMs: number;
  private readonly retryMaxMs: number;
  private readonly now: () => number;
  private readonly listeners = new Set<() => void>();
  private readonly queue: QueuedEvent[] = [];
  private wire: RustDeskWire | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private status: TransportStatus = 'offline';
  private dropped = 0;
  private sent = 0;
  private skipped = 0;
  private attempts = 0;
  private openedAt: number | null = null;
  private lastError: string | null = null;
  private snapshot: TransportState;
  private dead = false;

  constructor(options: RustDeskTransportOptions) {
    this.createWire = options.createWire;
    this.peerPlatform = options.peerPlatform ?? 'Windows';
    this.maxQueue = options.maxQueue ?? DEFAULTS.maxQueue;
    this.maxAgeMs = options.maxAgeMs ?? DEFAULTS.maxAgeMs;
    this.retryBaseMs = options.retryBaseMs ?? DEFAULTS.retryBaseMs;
    this.retryMaxMs = options.retryMaxMs ?? DEFAULTS.retryMaxMs;
    this.now = options.now ?? (() => Date.now());
    this.snapshot = this.build();
  }

  // The line comes up. A second call while the line stands does nothing.
  connect(): void {
    if (this.dead || this.status === 'connecting' || this.status === 'online') return;
    this.status = 'connecting';
    this.attempts += 1;
    this.publish();
    let wire: RustDeskWire;
    try {
      wire = this.createWire();
    } catch (error) {
      // A broken address does not heal itself, so the line stays down and no retry is scheduled.
      this.lastError = error instanceof Error ? error.message : 'Das Gateway ließ sich nicht öffnen';
      this.status = 'offline';
      this.publish();
      return;
    }
    this.wire = wire;
    this.openedAt = null;
    // A report of a line that is no longer the current one counts for nothing: after "Trennen" the socket still
    // reports its end, and that must not read as a line that comes back on its own.
    const current = () => this.wire === wire;
    wire.onOpen(() => {
      if (!current()) return;
      this.status = 'online';
      this.lastError = null;
      this.openedAt = this.now();
      this.flush();
      this.publish();
    });
    wire.onError((message) => {
      if (!current()) return;
      // An error on the line means the line is broken. The browser does not always close the socket after it, so
      // the retry starts here and not only on the close.
      this.lastError = message;
      this.scheduleRetry();
    });
    wire.onClose((reason) => {
      if (!current()) return;
      this.lastError = reason;
      this.scheduleRetry();
    });
  }

  // The line goes down on purpose: no retry, the queue stays where it is. The socket reports its end after the
  // close, so the line is let go first and the report finds no current line.
  disconnect(): void {
    this.cancelRetry();
    const wire = this.wire;
    this.wire = null;
    wire?.close();
    this.status = 'offline';
    this.publish();
  }

  // What the desk says goes to the far machine. While the line is down the events wait in the queue.
  send(command: Command): void {
    if (this.dead) return;
    const events = toRustDeskEvents(command, { peerPlatform: this.peerPlatform });
    if (events.length === 0) {
      // A command that has no wire form — the placement of the panel stays on this side.
      this.skipped += 1;
      this.publish();
      return;
    }
    for (const event of events) this.dispatch(event);
  }

  // The state for useSyncExternalStore and friends: a new object only when a number moved.
  state(): TransportState {
    return this.snapshot;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  // The end of the transport: the retry stops, the line closes, the queue goes. Nothing holds the class after this.
  dispose(): void {
    this.dead = true;
    this.cancelRetry();
    const wire = this.wire;
    this.wire = null;
    wire?.close();
    this.queue.length = 0;
    this.listeners.clear();
  }

  // One event out: on the wire if the line stands, into the queue if it does not.
  private dispatch(event: RustDeskEvent): void {
    if (this.status === 'online' && this.wire !== null) {
      try {
        this.wire.send(JSON.stringify(event));
        this.sent += 1;
        this.publish();
        return;
      } catch (error) {
        this.lastError = error instanceof Error ? error.message : 'Das Senden schlug fehl';
      }
    }
    this.enqueue(event);
    this.publish();
  }

  // The queue never grows past its bound. What falls out first is what may be lost: a movement of the pointer.
  // A keystroke and a click stay as long as there is room, because a lost one leaves the far machine in a wrong state.
  private enqueue(event: RustDeskEvent): void {
    this.queue.push({ event, at: this.now() });
    while (this.queue.length > this.maxQueue) {
      this.queue.splice(this.findDropIndex(), 1);
      this.dropped += 1;
    }
  }

  // The oldest event that may be lost, or the oldest of all when every event is one that must not be lost.
  private findDropIndex(): number {
    for (let index = 0; index < this.queue.length; index += 1) {
      const entry = this.queue[index];
      if (entry !== undefined && !isStateBearing(entry.event)) return index;
    }
    return 0;
  }

  // The line stands: the waiting events go out in the order they came, and the ones that waited too long go out
  // never — a keystroke of ten seconds ago belongs to a session that is long gone.
  private flush(): void {
    const now = this.now();
    const fresh = this.queue.filter((entry) => now - entry.at <= this.maxAgeMs);
    this.dropped += this.queue.length - fresh.length;
    this.queue.length = 0;
    for (const entry of fresh) {
      try {
        this.wire?.send(JSON.stringify(entry.event));
        this.sent += 1;
      } catch (error) {
        this.lastError = error instanceof Error ? error.message : 'Das Senden schlug fehl';
        this.enqueue(entry.event);
      }
    }
  }

  // The next attempt comes later and later, but never later than the cap. A line that stood as long as a keystroke
  // waits was a usable one: its end is a new outage, the series starts afresh, and what the technician types now
  // does not expire while the line waits. A line that breaks right after it came up keeps the series going, so that
  // a gateway that drops every line is not rung twice a second.
  private scheduleRetry(): void {
    if (this.dead) return;
    if (this.openedAt !== null && this.now() - this.openedAt >= this.maxAgeMs) this.attempts = 0;
    this.openedAt = null;
    // The old line goes: a socket that failed does not stay open.
    this.wire?.close();
    this.wire = null;
    this.status = 'reconnecting';
    this.publish();
    this.cancelRetry();
    const delay = Math.min(this.retryMaxMs, this.retryBaseMs * 2 ** Math.max(0, this.attempts - 1));
    this.timer = setTimeout(() => {
      this.timer = null;
      this.connect();
    }, delay);
  }

  private cancelRetry(): void {
    if (this.timer === null) return;
    clearTimeout(this.timer);
    this.timer = null;
  }

  private publish(): void {
    this.snapshot = this.build();
    for (const listener of this.listeners) listener();
  }

  private build(): TransportState {
    return {
      status: this.status,
      queued: this.queue.length,
      dropped: this.dropped,
      sent: this.sent,
      skipped: this.skipped,
      attempts: this.attempts,
      lastError: this.lastError,
    };
  }
}

// Whether an event leaves a lasting state on the far machine: a keystroke, a click, a switch of the screen.
function isStateBearing(event: RustDeskEvent): boolean {
  if (event.messageType === 'keyEvent') return true;
  if (event.messageType === 'misc') return true;
  const mask = event.mouseEvent.mask & 0x7;
  return mask === MOUSE_TYPE_DOWN || mask === MOUSE_TYPE_UP;
}
