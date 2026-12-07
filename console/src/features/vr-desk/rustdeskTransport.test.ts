import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RustDeskTransport } from './rustdeskTransport';
import type { RustDeskWire } from './rustdeskWire';

// A wire that remembers what it got and lets the test open, fail or break it.
class FakeWire implements RustDeskWire {
  sent: string[] = [];
  closed = false;
  private openListener: (() => void) | null = null;
  private closeListener: ((reason: string) => void) | null = null;
  private errorListener: ((message: string) => void) | null = null;

  send(data: string): void {
    if (this.closed) throw new Error('Der Socket ist zu');
    this.sent.push(data);
  }

  close(): void {
    this.closed = true;
  }

  onOpen(listener: () => void): void {
    this.openListener = listener;
  }

  onClose(listener: (reason: string) => void): void {
    this.closeListener = listener;
  }

  onError(listener: (message: string) => void): void {
    this.errorListener = listener;
  }

  open(): void {
    this.openListener?.();
  }

  fail(reason: string): void {
    this.closeListener?.(reason);
  }

  // The socket dies without telling: the write goes into the void.
  breakSilently(): void {
    this.closed = true;
  }

  complain(message: string): void {
    this.errorListener?.(message);
  }
}

let wires: FakeWire[];
let clock: number;

const transport = (options: Partial<ConstructorParameters<typeof RustDeskTransport>[0]> = {}) =>
  new RustDeskTransport({
    createWire: () => {
      const wire = new FakeWire();
      wires.push(wire);
      return wire;
    },
    now: () => clock,
    ...options,
  });

const frame = (index: number) => JSON.parse(wires[0]?.sent[index] ?? '{}') as { messageType: string };

beforeEach(() => {
  wires = [];
  clock = 1_000;
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('RustDeskTransport', () => {
  it('connect_opensTheWireAndSaysSo', () => {
    const line = transport();
    expect(line.state().status).toBe('offline');
    line.connect();
    expect(line.state().status).toBe('connecting');
    wires[0]?.open();
    expect(line.state().status).toBe('online');
  });

  it('send_writesTheEventStraightToTheWireWhileTheLineStands', () => {
    const line = transport();
    line.connect();
    wires[0]?.open();
    line.send({ kind: 'key', code: 'BracketLeft', char: 'ü', modifiers: [] });
    expect(wires[0]?.sent).toHaveLength(1);
    expect(frame(0).messageType).toBe('keyEvent');
    expect(line.state().sent).toBe(1);
    expect(line.state().queued).toBe(0);
  });

  it('send_waitsInTheQueueWhileTheLineIsDown', () => {
    const line = transport();
    line.send({ kind: 'key', code: 'KeyA', char: 'a', modifiers: [] });
    expect(line.state().queued).toBe(1);
    expect(line.state().sent).toBe(0);
    expect(wires[0]).toBeUndefined();
  });

  it('theQueue_goesOutInTheOrderItCame', () => {
    const line = transport();
    line.send({ kind: 'key', code: 'KeyA', char: 'a', modifiers: [] });
    line.send({ kind: 'key', code: 'KeyB', char: 'b', modifiers: [] });
    line.connect();
    wires[0]?.open();
    expect(wires[0]?.sent).toHaveLength(2);
    expect((JSON.parse(wires[0]?.sent[0] ?? '{}') as { keyEvent: { unicode: number } }).keyEvent.unicode).toBe(97);
    expect((JSON.parse(wires[0]?.sent[1] ?? '{}') as { keyEvent: { unicode: number } }).keyEvent.unicode).toBe(98);
    expect(line.state().queued).toBe(0);
  });

  it('theQueue_neverGrowsPastItsBound', () => {
    const line = transport({ maxQueue: 4 });
    for (let index = 0; index < 10; index += 1) {
      line.send({ kind: 'mouse', dx: 1, dy: 0 });
    }
    expect(line.state().queued).toBe(4);
    expect(line.state().dropped).toBe(6);
  });

  it('theQueue_losesTheMovementFirstAndKeepsTheKeystroke', () => {
    const line = transport({ maxQueue: 1 });
    line.send({ kind: 'mouse', dx: 1, dy: 0 });
    line.send({ kind: 'key', code: 'KeyA', char: 'a', modifiers: [] });
    expect(line.state().queued).toBe(1);
    // The movement went, the keystroke stayed: a lost keystroke leaves the far machine in a wrong state.
    line.connect();
    wires[0]?.open();
    expect(wires[0]?.sent).toHaveLength(1);
    expect(frame(0).messageType).toBe('keyEvent');
    expect(line.state().dropped).toBe(1);
  });

  it('theQueue_losesTheOldestWhenEveryEventIsOneThatMustNotBeLost', () => {
    const line = transport({ maxQueue: 1 });
    line.send({ kind: 'key', code: 'KeyA', char: 'a', modifiers: [] });
    line.send({ kind: 'key', code: 'KeyB', char: 'b', modifiers: [] });
    expect(line.state().queued).toBe(1);
    expect(line.state().dropped).toBe(1);
  });

  it('theQueue_losesWhatWaitedTooLong', () => {
    const line = transport({ maxAgeMs: 5_000 });
    line.send({ kind: 'key', code: 'KeyA', char: 'a', modifiers: [] });
    clock += 5_001;
    line.connect();
    wires[0]?.open();
    // A keystroke of ten seconds ago belongs to a session that is long gone.
    expect(wires[0]?.sent).toHaveLength(0);
    expect(line.state().dropped).toBe(1);
  });

  it('theQueue_keepsWhatIsStillYoung', () => {
    const line = transport({ maxAgeMs: 5_000 });
    line.send({ kind: 'key', code: 'KeyA', char: 'a', modifiers: [] });
    clock += 4_999;
    line.connect();
    wires[0]?.open();
    expect(wires[0]?.sent).toHaveLength(1);
  });

  it('theLine_comesBackAfterItBroke', () => {
    const line = transport({ retryBaseMs: 500, retryMaxMs: 30_000 });
    line.connect();
    wires[0]?.open();
    wires[0]?.fail('Die Verbindung wurde geschlossen');
    expect(line.state().status).toBe('reconnecting');
    expect(line.state().lastError).toBe('Die Verbindung wurde geschlossen');
    // The next attempt waits, and waits longer with every attempt.
    vi.advanceTimersByTime(499);
    expect(wires).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(wires).toHaveLength(2);
  });

  it('theLine_waitsLongerWithEveryAttempt', () => {
    const line = transport({ retryBaseMs: 500, retryMaxMs: 30_000 });
    line.connect();
    wires[0]?.fail('kaputt');
    vi.advanceTimersByTime(500);
    expect(wires).toHaveLength(2);
    wires[1]?.fail('kaputt');
    vi.advanceTimersByTime(999);
    expect(wires).toHaveLength(2);
    vi.advanceTimersByTime(1);
    expect(wires).toHaveLength(3);
  });

  it('theLine_staysUnderItsCap', () => {
    const line = transport({ retryBaseMs: 1_000, retryMaxMs: 2_000 });
    line.connect();
    for (let attempt = 0; attempt < 6; attempt += 1) {
      wires[wires.length - 1]?.fail('kaputt');
      vi.advanceTimersByTime(2_000);
    }
    expect(wires).toHaveLength(7);
  });

  it('theWait_startsAfreshAfterALineThatStood', () => {
    const line = transport({ retryBaseMs: 500, retryMaxMs: 30_000, maxAgeMs: 10_000 });
    line.connect();
    for (let attempt = 0; attempt < 3; attempt += 1) {
      wires[wires.length - 1]?.fail('kaputt');
      vi.advanceTimersByTime(30_000);
    }
    expect(wires).toHaveLength(4);
    // The line stood for ten seconds, less than the cap. It was a usable one, and its end is a new outage: the next
    // attempt waits no longer than the first one, or what the technician types now expires before the line is back.
    wires[3]?.open();
    clock += 10_000;
    wires[3]?.fail('kaputt');
    vi.advanceTimersByTime(499);
    expect(wires).toHaveLength(4);
    vi.advanceTimersByTime(1);
    expect(wires).toHaveLength(5);
  });

  it('theWait_keepsGrowingWhileTheLineBreaksRightAfterItCameUp', () => {
    const line = transport({ retryBaseMs: 500, retryMaxMs: 2_000 });
    line.connect();
    wires[0]?.fail('kaputt');
    vi.advanceTimersByTime(500);
    wires[1]?.open();
    // The line stood for no time at all: a gateway that takes the line and drops it must not be rung twice a second.
    wires[1]?.fail('kaputt');
    vi.advanceTimersByTime(999);
    expect(wires).toHaveLength(2);
    vi.advanceTimersByTime(1);
    expect(wires).toHaveLength(3);
  });

  it('disconnect_keepsTheLineDown', () => {
    const line = transport({ retryBaseMs: 500 });
    line.connect();
    wires[0]?.open();
    line.disconnect();
    // The browser reports the end of the socket after the close. That report must not bring the line back on its
    // own: a technician who pressed "Trennen" expects that nothing goes out from now on.
    wires[0]?.fail('Die Verbindung wurde geschlossen');
    expect(line.state().status).toBe('offline');
    expect(line.state().lastError).toBeNull();
    line.send({ kind: 'key', code: 'KeyA', char: 'a', modifiers: [] });
    expect(line.state().queued).toBe(1);
    vi.advanceTimersByTime(60_000);
    expect(wires).toHaveLength(1);
    expect(wires[0]?.sent).toHaveLength(0);
  });

  it('disconnect_whileTheLineComesUp_ignoresWhatTheSocketReportsAfterwards', () => {
    const line = transport({ retryBaseMs: 500 });
    line.connect();
    line.disconnect();
    wires[0]?.complain('Der WebSocket meldet einen Fehler');
    wires[0]?.fail('Die Verbindung wurde geschlossen');
    expect(line.state().status).toBe('offline');
    expect(line.state().lastError).toBeNull();
    vi.advanceTimersByTime(60_000);
    expect(wires).toHaveLength(1);
  });

  it('disconnect_letsTheTechnicianConnectAgain', () => {
    const line = transport({ retryBaseMs: 500 });
    line.connect();
    wires[0]?.open();
    line.disconnect();
    wires[0]?.fail('Die Verbindung wurde geschlossen');
    line.connect();
    expect(wires).toHaveLength(2);
    wires[1]?.open();
    expect(line.state().status).toBe('online');
  });

  it('anEventThatGoesOutWhileTheLineDies_waitsForTheNextAttempt', () => {
    const line = transport();
    line.connect();
    wires[0]?.open();
    wires[0]?.breakSilently();
    line.send({ kind: 'key', code: 'KeyA', char: 'a', modifiers: [] });
    expect(line.state().queued).toBe(1);
    expect(line.state().lastError).not.toBeNull();
  });

  it('aCommandWithoutAWireForm_isCountedAndNotSent', () => {
    const line = transport();
    line.connect();
    wires[0]?.open();
    line.send({ kind: 'placement', distance: 4, size: 2 });
    expect(wires[0]?.sent).toHaveLength(0);
    expect(line.state().skipped).toBe(1);
  });

  it('theState_isANewObjectOnlyWhenSomethingMoved', () => {
    const line = transport();
    const first = line.state();
    expect(line.state()).toBe(first);
    line.connect();
    expect(line.state()).not.toBe(first);
  });

  it('subscribe_hearsEveryStepAndStopsOnItsOwn', () => {
    const line = transport();
    let heard = 0;
    const unsubscribe = line.subscribe(() => { heard += 1; });
    line.connect();
    expect(heard).toBe(1);
    unsubscribe();
    line.connect();
    expect(heard).toBe(1);
  });

  it('dispose_stopsEverythingForGood', () => {
    const line = transport();
    line.connect();
    wires[0]?.open();
    line.send({ kind: 'key', code: 'KeyA', char: 'a', modifiers: [] });
    line.dispose();
    // Zero leak: the line is closed, the retry stops, and nothing goes out any more.
    expect(wires[0]?.closed).toBe(true);
    line.send({ kind: 'key', code: 'KeyB', char: 'b', modifiers: [] });
    expect(wires[0]?.sent).toHaveLength(1);
    expect(line.state().queued).toBe(0);
    vi.advanceTimersByTime(60_000);
    expect(wires).toHaveLength(1);
  });

  it('dispose_stopsAPendingRetry', () => {
    const line = transport({ retryBaseMs: 500 });
    line.connect();
    wires[0]?.fail('kaputt');
    line.dispose();
    vi.advanceTimersByTime(60_000);
    expect(wires).toHaveLength(1);
  });

  it('aBrokenAddress_doesNotRetryForever', () => {
    const line = new RustDeskTransport({
      createWire: () => { throw new Error('Kein Gateway eingerichtet'); },
      now: () => clock,
    });
    line.connect();
    expect(line.state().status).toBe('offline');
    expect(line.state().lastError).toBe('Kein Gateway eingerichtet');
    vi.advanceTimersByTime(60_000);
    expect(line.state().attempts).toBe(1);
  });

  it('anErrorOnTheLine_startsTheNextAttempt', () => {
    const line = transport({ retryBaseMs: 500 });
    line.connect();
    // The browser does not always close a socket that failed, so the error alone must start the retry.
    wires[0]?.complain('Der WebSocket meldet einen Fehler');
    expect(line.state().status).toBe('reconnecting');
    expect(line.state().lastError).toBe('Der WebSocket meldet einen Fehler');
    vi.advanceTimersByTime(500);
    expect(wires).toHaveLength(2);
  });

  it('theOldLine_goesWhenTheNextOneComes', () => {
    const line = transport({ retryBaseMs: 500 });
    line.connect();
    wires[0]?.fail('kaputt');
    expect(wires[0]?.closed).toBe(true);
  });
});
