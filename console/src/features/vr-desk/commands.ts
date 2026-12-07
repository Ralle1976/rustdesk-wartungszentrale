// What the desk sends to the far machine: one command per touch, whatever transport carries it. The sink of the desk
// is exchangeable — today a ring buffer on the page stands in for the RustDesk client, tomorrow the headset does.
export type Modifier = 'shift' | 'ctrl' | 'alt' | 'altGr' | 'win';

export type Command =
  | { kind: 'key'; code: string; char: string; modifiers: Modifier[] }
  // An atomic chord of the system, like Strg+Alt+Entf: the far side takes the keys together or not at all.
  | { kind: 'chord'; label: string; keys: string[] }
  // A relative movement of the pointer, as a trackpad gives it.
  | { kind: 'mouse'; dx: number; dy: number }
  | { kind: 'button'; button: 'left' | 'right' | 'middle'; down: boolean }
  // Scroll steps, positive up the page and negative down.
  | { kind: 'scroll'; steps: number }
  // The screen of the far machine, counted from one as a person counts screens.
  | { kind: 'monitor'; index: number }
  // Where the panel floats in front of the person: distance in five steps, size in five steps.
  | { kind: 'placement'; distance: number; size: number }
  | { kind: 'recenter' };

// One order of the modifiers for every list, so the state and the protocol line read the same way every time.
export const MODIFIER_ORDER: readonly Modifier[] = ['shift', 'ctrl', 'alt', 'altGr', 'win'];

const MODIFIER_NAMES: Record<Modifier, string> = { shift: 'Umschalt', ctrl: 'Strg', alt: 'Alt', altGr: 'AltGr', win: 'Win' };

const BUTTON_NAMES: Record<'left' | 'right' | 'middle', string> = { left: 'Linke', right: 'Rechte', middle: 'Mittlere' };

// The keys that are not a character, by the name a German keyboard gives them.
const KEY_NAMES: Record<string, string> = {
  Enter: 'Eingabetaste',
  Backspace: 'Rücktaste',
  Tab: 'Tabulator',
  ArrowUp: 'Pfeiltaste hoch',
  ArrowDown: 'Pfeiltaste runter',
  ArrowLeft: 'Pfeiltaste links',
  ArrowRight: 'Pfeiltaste rechts',
};

// A number with its direction, and the minus of typography, not of the keyboard.
const step = (value: number): string => (value > 0 ? `+${value}` : value < 0 ? `−${-value}` : '0');

// The German line of the protocol: what a person reads in the log of the desk, one line per command.
export function describe(command: Command): string {
  switch (command.kind) {
    case 'key': {
      // The space bar types a character like any key, and the log names it instead of showing nothing.
      if (command.char === ' ') return 'Leertaste';
      const modifiers = command.modifiers.map((modifier) => MODIFIER_NAMES[modifier]).join('+');
      const name = KEY_NAMES[command.code] ?? `Taste: ${command.char}`;
      return modifiers === '' ? name : `${name} (${modifiers})`;
    }
    case 'chord':
      return `Kürzel: ${command.label}`;
    case 'mouse':
      return `Maus bewegt (${step(command.dx)}, ${step(command.dy)})`;
    case 'button':
      return `${BUTTON_NAMES[command.button]} Maustaste ${command.down ? 'gedrückt' : 'losgelassen'}`;
    case 'scroll':
      return `Gescrollt (${step(command.steps)})`;
    case 'monitor':
      return `Monitor ${command.index} gewählt`;
    case 'placement':
      return `Abstand ${command.distance}, Größe ${command.size}`;
    case 'recenter':
      return 'Zentriert';
  }
}
