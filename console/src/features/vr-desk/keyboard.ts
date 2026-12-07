import type { Modifier } from './commands';

// The German QWERTZ layout as data: every key knows the code for the transport, the character it shows and types,
// and what the other two levels give. A letter carries no shift entry of its own — shift writes it in capitals.
export type KeyDef = { code: string; base: string; shift?: string; altGr?: string; wide?: boolean };

// A key that does something other than a character: it ends a line, takes one back or jumps to the next column. Its
// base is its name and never a single letter — the desk hands the base on as the character of the command, so nothing
// downstream may take it for something that was typed. Wide: it takes the room of two keys, as on the keyboard.
export const TAB_KEY: KeyDef = { code: 'Tab', base: 'Tab', wide: true };
export const BACKSPACE_KEY: KeyDef = { code: 'Backspace', base: 'Rücktaste', wide: true };
export const ENTER_KEY: KeyDef = { code: 'Enter', base: 'Eingabe', wide: true };

// The four rows of typing, from the circumflex down to the comma, with Tab, Backspace and Enter where the keyboard
// puts them. The modifiers, the chords and the space bar stand in their own lists below.
export const ROWS: KeyDef[][] = [
  [
    { code: 'Backquote', base: '^', shift: '°' },
    { code: 'Digit1', base: '1', shift: '!' },
    { code: 'Digit2', base: '2', shift: '"', altGr: '²' },
    { code: 'Digit3', base: '3', shift: '§', altGr: '³' },
    { code: 'Digit4', base: '4', shift: '$' },
    { code: 'Digit5', base: '5', shift: '%' },
    { code: 'Digit6', base: '6', shift: '&' },
    { code: 'Digit7', base: '7', shift: '/', altGr: '{' },
    { code: 'Digit8', base: '8', shift: '(', altGr: '[' },
    { code: 'Digit9', base: '9', shift: ')', altGr: ']' },
    { code: 'Digit0', base: '0', shift: '=', altGr: '}' },
    { code: 'Minus', base: 'ß', shift: '?', altGr: '\\' },
    { code: 'Equal', base: '´', shift: '`' },
    BACKSPACE_KEY,
  ],
  [
    TAB_KEY,
    { code: 'KeyQ', base: 'q', altGr: '@' },
    { code: 'KeyW', base: 'w' },
    { code: 'KeyE', base: 'e', altGr: '€' },
    { code: 'KeyR', base: 'r' },
    { code: 'KeyT', base: 't' },
    { code: 'KeyZ', base: 'z' },
    { code: 'KeyU', base: 'u' },
    { code: 'KeyI', base: 'i' },
    { code: 'KeyO', base: 'o' },
    { code: 'KeyP', base: 'p' },
    { code: 'BracketLeft', base: 'ü' },
    { code: 'BracketRight', base: '+', shift: '*', altGr: '~' },
  ],
  [
    { code: 'KeyA', base: 'a' },
    { code: 'KeyS', base: 's' },
    { code: 'KeyD', base: 'd' },
    { code: 'KeyF', base: 'f' },
    { code: 'KeyG', base: 'g' },
    { code: 'KeyH', base: 'h' },
    { code: 'KeyJ', base: 'j' },
    { code: 'KeyK', base: 'k' },
    { code: 'KeyL', base: 'l' },
    { code: 'Semicolon', base: 'ö' },
    { code: 'Quote', base: 'ä' },
    { code: 'Backslash', base: '#', shift: "'" },
    ENTER_KEY,
  ],
  [
    { code: 'IntlBackslash', base: '<', shift: '>', altGr: '|' },
    { code: 'KeyY', base: 'y' },
    { code: 'KeyX', base: 'x' },
    { code: 'KeyC', base: 'c' },
    { code: 'KeyV', base: 'v' },
    { code: 'KeyB', base: 'b' },
    { code: 'KeyN', base: 'n' },
    { code: 'KeyM', base: 'm' },
    { code: 'Comma', base: ',', shift: ';' },
    { code: 'Period', base: '.', shift: ':' },
    { code: 'Slash', base: '-', shift: '_' },
  ],
];

// The four arrow keys in one row, left to right as the keyboard prints them. They carry their name like every key
// that is not a character; `labelFor` swaps the name for the arrow.
export const ARROW_KEYS: KeyDef[] = [
  { code: 'ArrowLeft', base: 'Pfeil links' },
  { code: 'ArrowDown', base: 'Pfeil runter' },
  { code: 'ArrowUp', base: 'Pfeil hoch' },
  { code: 'ArrowRight', base: 'Pfeil rechts' },
];

// What the arrow keys show instead of their name: the arrow is the one sign every keyboard prints the same way.
const ARROW_GLYPHS: Record<string, string> = { ArrowLeft: '←', ArrowUp: '↑', ArrowDown: '↓', ArrowRight: '→' };

// The row above the letters: what a person in support reaches for first, and Delete for the chord with the system.
export const FUNCTION_KEYS: KeyDef[] = [
  { code: 'Escape', base: 'Esc' },
  { code: 'F1', base: 'F1' },
  { code: 'F2', base: 'F2' },
  { code: 'F3', base: 'F3' },
  { code: 'F4', base: 'F4' },
  { code: 'F5', base: 'F5' },
  { code: 'F6', base: 'F6' },
  { code: 'F7', base: 'F7' },
  { code: 'F8', base: 'F8' },
  { code: 'F9', base: 'F9' },
  { code: 'F10', base: 'F10' },
  { code: 'F11', base: 'F11' },
  { code: 'F12', base: 'F12' },
  { code: 'Delete', base: 'Entf' },
];

// The chords of the system that no single key gives: the desk sends them whole, and Win and Esc live as keys too —
// Esc in the function row, Win in the modifier bar.
export const CHORDS: { label: string; keys: string[] }[] = [
  { label: 'Strg+Alt+Entf', keys: ['ControlLeft', 'AltLeft', 'Delete'] },
  { label: 'Alt+Tab', keys: ['AltLeft', 'Tab'] },
  { label: 'Win+D', keys: ['MetaLeft', 'KeyD'] },
  { label: 'Win+L', keys: ['MetaLeft', 'KeyL'] },
];

// The sticky switches of the bar: shift and AltGr let go after one character key, the rest stay until switched off.
export const MODIFIER_KEYS: { modifier: Modifier; label: string }[] = [
  { modifier: 'shift', label: 'Umschalt' },
  { modifier: 'ctrl', label: 'Strg' },
  { modifier: 'alt', label: 'Alt' },
  { modifier: 'altGr', label: 'AltGr' },
  { modifier: 'win', label: 'Win' },
];

// The space bar: a wide key that types the one character nobody sees.
export const SPACE_KEY: KeyDef = { code: 'Space', base: ' ', wide: true };

// What a key gives with the levels held: AltGr wins over shift, and shift writes capitals where the layout has no
// character of its own. A key with a name keeps it on every level: Esc does not become ESC.
export function charFor(key: KeyDef, shift: boolean, altGr: boolean): string {
  if (key.base.length !== 1) return key.base;
  if (altGr && key.altGr !== undefined) return key.altGr;
  if (shift) return key.shift ?? key.base.toUpperCase();
  return key.base;
}

// What a key shows on a keyboard: the character of the level that is on, or the arrow for an arrow key.
export function labelFor(key: KeyDef, shift: boolean, altGr: boolean): string {
  return ARROW_GLYPHS[key.code] ?? charFor(key, shift, altGr);
}

// The rows of a whole keyboard, top to bottom: the function keys, the four rows of typing and the arrow keys at the
// end of the bottom row. Every keyboard that draws the layout in rows draws this list, so none of them loses a key.
export const KEY_ROWS: readonly (readonly KeyDef[])[] = [FUNCTION_KEYS, ...ROWS.slice(0, 3), [...ROWS[3], ...ARROW_KEYS]];
