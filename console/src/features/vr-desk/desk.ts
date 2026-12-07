import { MODIFIER_ORDER, type Command, type Modifier } from './commands';
import { charFor, type KeyDef } from './keyboard';

// What the panel shows: the switch, the screen of the far machine, the place of the panel in five steps each, and
// the modifiers of the bar. The subscribers get the modifiers as a sorted array, never as the live set.
export type DeskState = {
  enabled: boolean;
  monitor: number;
  distance: number;
  size: number;
  modifiers: readonly Modifier[];
};

// The panel floats in five steps of distance and five of size, and it starts in the middle of both.
const FIRST_STEP = 1;
const LAST_STEP = 5;
const MIDDLE_STEP = 3;

const clamp = (value: number, low: number, high: number): number => Math.min(high, Math.max(low, value));

// The desk behind the page: it holds the state the panel shows and turns every touch into a command for the sink.
// The sink is the exchangeable part — today a ring buffer on the page, later the transport to the RustDesk client.
// No timer, no DOM and no global listener live in this layer: the class runs in a test as well as in a headset.
export class ControlDesk {
  private readonly sink: (command: Command) => void;
  private readonly monitorCount: number;
  private readonly listeners = new Set<() => void>();
  private readonly modifiers = new Set<Modifier>();
  private enabled = false;
  private monitor = 1;
  private distance = MIDDLE_STEP;
  private size = MIDDLE_STEP;
  private snapshot: DeskState;
  private dead = false;

  constructor(sink: (command: Command) => void, monitors = 4) {
    this.sink = sink;
    this.monitorCount = Math.max(1, Math.floor(monitors));
    this.snapshot = this.build();
  }

  enable(): void {
    this.enabled = true;
    this.notify();
  }

  disable(): void {
    this.enabled = false;
    this.notify();
  }

  toggle(): void {
    if (this.enabled) this.disable();
    else this.enable();
  }

  // A character key: the sticky modifiers travel with the command, and the one-shot levels — shift and AltGr — let
  // go of the key afterwards. Ctrl, Alt and Win stay until the bar switches them off.
  pressKey(key: KeyDef): void {
    const modifiers = this.sortedModifiers();
    const char = charFor(key, this.modifiers.has('shift'), this.modifiers.has('altGr'));
    this.emit({ kind: 'key', code: key.code, char, modifiers });
    const letShiftGo = this.modifiers.delete('shift');
    const letAltGrGo = this.modifiers.delete('altGr');
    if (letShiftGo || letAltGrGo) this.notify();
  }

  // A chord of the system goes out whole: the far side takes the keys together or not at all.
  pressChord(chord: { label: string; keys: string[] }): void {
    this.emit({ kind: 'chord', label: chord.label, keys: [...chord.keys] });
  }

  // A sticky switch of the bar: the state moves, the UI shows it, and nothing goes out until a key uses it.
  toggleModifier(modifier: Modifier): void {
    if (!this.modifiers.delete(modifier)) this.modifiers.add(modifier);
    this.notify();
  }

  selectMonitor(index: number): void {
    this.monitor = clamp(Math.floor(index), 1, this.monitorCount);
    this.emit({ kind: 'monitor', index: this.monitor });
    this.notify();
  }

  // The trackpad: whole pixels, and a movement to nowhere is no command.
  moveMouse(dx: number, dy: number): void {
    const x = Math.round(dx);
    const y = Math.round(dy);
    if (x === 0 && y === 0) return;
    this.emit({ kind: 'mouse', dx: x, dy: y });
  }

  pressButton(button: 'left' | 'right' | 'middle', down: boolean): void {
    this.emit({ kind: 'button', button, down });
  }

  scroll(steps: number): void {
    this.emit({ kind: 'scroll', steps });
  }

  setDistance(distance: number): void {
    this.place(distance, this.size);
  }

  setSize(size: number): void {
    this.place(this.distance, size);
  }

  // The one button that always helps: the panel back to its middle place and the bar of modifiers empty.
  recenter(): void {
    this.distance = MIDDLE_STEP;
    this.size = MIDDLE_STEP;
    this.modifiers.clear();
    this.emit({ kind: 'recenter' });
    this.notify();
  }

  // The snapshot for useSyncExternalStore and friends: a new object only when something moved, so React can compare
  // by identity and render forever without a loop.
  state(): DeskState {
    return this.snapshot;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  // The end of the desk: every subscriber goes and the sink stays dry for good. Nothing holds the class after this.
  dispose(): void {
    this.dead = true;
    this.listeners.clear();
  }

  // Distance and size travel in one command: the far side places the panel as a whole.
  private place(distance: number, size: number): void {
    this.distance = clamp(Math.round(distance), FIRST_STEP, LAST_STEP);
    this.size = clamp(Math.round(size), FIRST_STEP, LAST_STEP);
    this.emit({ kind: 'placement', distance: this.distance, size: this.size });
    this.notify();
  }

  private emit(command: Command): void {
    if (this.dead) return;
    this.sink(command);
  }

  private notify(): void {
    this.snapshot = this.build();
    for (const listener of this.listeners) listener();
  }

  private build(): DeskState {
    return {
      enabled: this.enabled,
      monitor: this.monitor,
      distance: this.distance,
      size: this.size,
      modifiers: this.sortedModifiers(),
    };
  }

  private sortedModifiers(): Modifier[] {
    return [...this.modifiers].sort((one, other) => MODIFIER_ORDER.indexOf(one) - MODIFIER_ORDER.indexOf(other));
  }
}
