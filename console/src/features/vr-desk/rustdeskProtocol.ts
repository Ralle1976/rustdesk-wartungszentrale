import type { Command, Modifier } from './commands';
import { ROWS, SPACE_KEY } from './keyboard';

// The wire of the RustDesk client, in the shape the upstream protocol gives it. Every name and every number here
// comes from the RustDesk sources, so a peer or a gateway reads the same fields:
//   - the message schema from libs/base/protos/message.proto (Message, KeyEvent, MouseEvent, ControlKey, Misc)
//   - the mouse constants from src/common.rs (MOUSE_TYPE_*, MOUSE_BUTTON_*)
//   - the meaning of the keys from src/keyboard.rs (AltGr is RAlt, MetaLeft is Meta, CtrlAltDel is its own key)
// The numbers of the control keys are the ones a gateway needs to encode the field into protobuf.

// The named keys of the protocol. A key that is not a character travels under its name.
export type RustDeskControlKey =
  | 'Unknown' | 'Alt' | 'Backspace' | 'CapsLock' | 'Control' | 'Delete' | 'DownArrow' | 'End' | 'Escape'
  | 'F1' | 'F10' | 'F11' | 'F12' | 'F2' | 'F3' | 'F4' | 'F5' | 'F6' | 'F7' | 'F8' | 'F9'
  | 'Home' | 'LeftArrow' | 'Meta' | 'Option' | 'PageDown' | 'PageUp' | 'Return' | 'RightArrow'
  | 'Shift' | 'Space' | 'Tab' | 'UpArrow' | 'Numpad0' | 'Numpad1' | 'Numpad2' | 'Numpad3' | 'Numpad4'
  | 'Numpad5' | 'Numpad6' | 'Numpad7' | 'Numpad8' | 'Numpad9' | 'Cancel' | 'Clear' | 'Menu' | 'Pause'
  | 'Kana' | 'Hangul' | 'Junja' | 'Final' | 'Hanja' | 'Kanji' | 'Convert' | 'Select' | 'Print'
  | 'Execute' | 'Snapshot' | 'Insert' | 'Help' | 'Sleep' | 'Separator' | 'Scroll' | 'NumLock' | 'RWin'
  | 'Apps' | 'Multiply' | 'Add' | 'Subtract' | 'Decimal' | 'Divide' | 'Equals' | 'NumpadEnter'
  | 'RShift' | 'RControl' | 'RAlt' | 'VolumeMute' | 'VolumeUp' | 'VolumeDown' | 'Power'
  | 'CtrlAltDel' | 'LockScreen';

// The numbers of the enum ControlKey, as the proto counts them.
export const CONTROL_KEYS: Record<RustDeskControlKey, number> = {
  Unknown: 0, Alt: 1, Backspace: 2, CapsLock: 3, Control: 4, Delete: 5, DownArrow: 6, End: 7, Escape: 8,
  F1: 9, F10: 10, F11: 11, F12: 12, F2: 13, F3: 14, F4: 15, F5: 16, F6: 17, F7: 18, F8: 19, F9: 20,
  Home: 21, LeftArrow: 22, Meta: 23, Option: 24, PageDown: 25, PageUp: 26, Return: 27, RightArrow: 28,
  Shift: 29, Space: 30, Tab: 31, UpArrow: 32, Numpad0: 33, Numpad1: 34, Numpad2: 35, Numpad3: 36,
  Numpad4: 37, Numpad5: 38, Numpad6: 39, Numpad7: 40, Numpad8: 41, Numpad9: 42, Cancel: 43, Clear: 44,
  Menu: 45, Pause: 46, Kana: 47, Hangul: 48, Junja: 49, Final: 50, Hanja: 51, Kanji: 52, Convert: 53,
  Select: 54, Print: 55, Execute: 56, Snapshot: 57, Insert: 58, Help: 59, Sleep: 60, Separator: 61,
  Scroll: 62, NumLock: 63, RWin: 64, Apps: 65, Multiply: 66, Add: 67, Subtract: 68, Decimal: 69,
  Divide: 70, Equals: 71, NumpadEnter: 72, RShift: 73, RControl: 74, RAlt: 75, VolumeMute: 76,
  VolumeUp: 77, VolumeDown: 78, Power: 79, CtrlAltDel: 100, LockScreen: 101,
};

// How the peer reads the keyboard. The desk has no scancodes of its own, so it writes characters and lets the peer
// put them on its own layout.
export type RustDeskKeyboardMode = 'Legacy' | 'Map' | 'Translate' | 'Auto';

// The three fields of the oneof of the message, in the camel case the protobuf JSON mapping uses.
export type RustDeskKeyEvent = {
  down: boolean;
  press: boolean;
  controlKey?: RustDeskControlKey;
  chr?: number;
  unicode?: number;
  modifiers: RustDeskControlKey[];
  mode: RustDeskKeyboardMode;
};

export type RustDeskMouseEvent = {
  mask: number;
  x: number;
  y: number;
  modifiers: RustDeskControlKey[];
};

export type RustDeskMiscEvent = {
  switchDisplay?: { display: number };
};

export type RustDeskEvent =
  | { messageType: 'keyEvent'; keyEvent: RustDeskKeyEvent }
  | { messageType: 'mouseEvent'; mouseEvent: RustDeskMouseEvent }
  | { messageType: 'misc'; misc: RustDeskMiscEvent };

// The mouse of the protocol: the low three bits of the mask say what happens, the bits above it say which button.
export const MOUSE_TYPE_MOVE = 0;
export const MOUSE_TYPE_DOWN = 1;
export const MOUSE_TYPE_UP = 2;
export const MOUSE_TYPE_WHEEL = 3;
export const MOUSE_TYPE_TRACKPAD = 4;
export const MOUSE_TYPE_MOVE_RELATIVE = 5;

export const MOUSE_BUTTON_LEFT = 0x01;
export const MOUSE_BUTTON_RIGHT = 0x02;
// The wheel of the protocol is the middle button of the hand — the peer presses the middle key with it.
export const MOUSE_BUTTON_WHEEL = 0x04;

// The mask of a mouse event: the button shifted by three, and the kind of the event in the low bits.
export const mouseMask = (button: number, type: number): number => (button << 3) | type;

// The platform of the peer. Only the chord of the system needs it: Windows takes Strg+Alt+Entf as one key.
export type PeerPlatform = 'Windows' | 'Linux' | 'macOS' | 'Android';

export type RustDeskOptions = { peerPlatform?: PeerPlatform };

// The keys of the desk that carry a name instead of a character.
const CODE_CONTROL: Record<string, RustDeskControlKey> = {
  Escape: 'Escape', Delete: 'Delete', Tab: 'Tab', Space: 'Space', Enter: 'Return', Backspace: 'Backspace',
  Home: 'Home', End: 'End', PageUp: 'PageUp', PageDown: 'PageDown', Insert: 'Insert',
  ArrowUp: 'UpArrow', ArrowDown: 'DownArrow', ArrowLeft: 'LeftArrow', ArrowRight: 'RightArrow',
  ControlLeft: 'Control', ControlRight: 'RControl', AltLeft: 'Alt', AltRight: 'RAlt', AltGr: 'RAlt',
  ShiftLeft: 'Shift', ShiftRight: 'RShift', MetaLeft: 'Meta', MetaRight: 'RWin',
  F1: 'F1', F2: 'F2', F3: 'F3', F4: 'F4', F5: 'F5', F6: 'F6',
  F7: 'F7', F8: 'F8', F9: 'F9', F10: 'F10', F11: 'F11', F12: 'F12',
};

// The modifiers of the bar in the language of the protocol. AltGr is the right Alt, as the upstream client sends it.
const MODIFIER_CONTROL: Record<Modifier, RustDeskControlKey> = {
  shift: 'Shift', ctrl: 'Control', alt: 'Alt', altGr: 'RAlt', win: 'Meta',
};

// The character of every key of the layout that has one, so a chord can name its letter.
const CODE_CHAR: Record<string, string> = {};
for (const key of [...ROWS.flat(), SPACE_KEY]) {
  if (key.base.length === 1) CODE_CHAR[key.code] = key.base;
}

// The codes that are modifiers and nothing else.
const MODIFIER_CODES = new Set([
  'ControlLeft', 'ControlRight', 'AltLeft', 'AltRight', 'AltGr', 'ShiftLeft', 'ShiftRight', 'MetaLeft', 'MetaRight',
]);

// The key that switches the screen of the far machine, with the chord that goes with it.
const CTRL_ALT_DEL: RustDeskControlKey = 'CtrlAltDel';

const keyEvent = (event: Omit<RustDeskKeyEvent, 'modifiers'> & { modifiers?: RustDeskControlKey[] }): RustDeskEvent => ({
  messageType: 'keyEvent',
  keyEvent: { modifiers: [], ...event },
});

const mouseEvent = (mask: number, x: number, y: number): RustDeskEvent => ({
  messageType: 'mouseEvent',
  mouseEvent: { mask, x, y, modifiers: [] },
});

// A character of the desk becomes the character of the peer: the peer translates it onto its own layout.
const characterEvent = (char: string, modifiers: RustDeskControlKey[]): RustDeskEvent =>
  keyEvent({ down: false, press: true, unicode: char.codePointAt(0), chr: 0, modifiers, mode: 'Translate' });

// A named key of the desk becomes the named key of the protocol.
const namedEvent = (controlKey: RustDeskControlKey, modifiers: RustDeskControlKey[]): RustDeskEvent =>
  keyEvent({ down: false, press: true, controlKey, modifiers, mode: 'Legacy' });

// The chords of the system: the modifiers go with the key they belong to, and the payload decides the shape.
function chordEvents(keys: string[], options: RustDeskOptions): RustDeskEvent[] {
  const modifiers: RustDeskControlKey[] = [];
  const payload: string[] = [];
  for (const code of keys) {
    if (MODIFIER_CODES.has(code)) {
      const control = CODE_CONTROL[code];
      if (control !== undefined && !modifiers.includes(control)) modifiers.push(control);
    } else {
      payload.push(code);
    }
  }
  const code = payload[0];
  if (code === undefined) return [];

  // Strg+Alt+Entf: Windows takes the three keys as one, every other platform takes Entf with the two modifiers.
  if (code === 'Delete' && modifiers.includes('Control') && modifiers.includes('Alt')) {
    if (options.peerPlatform === 'Windows') {
      return [keyEvent({ down: true, press: false, controlKey: CTRL_ALT_DEL, modifiers: [], mode: 'Legacy' })];
    }
    return [namedEvent('Delete', modifiers)];
  }

  // A payload that has a name of its own travels under that name.
  const control = CODE_CONTROL[code];
  if (control !== undefined) return [namedEvent(control, modifiers)];

  // A payload that is a letter travels as the character it stands for.
  const char = CODE_CHAR[code];
  if (char !== undefined) return [characterEvent(char, modifiers)];
  return [];
}

// What the desk says becomes the events of the protocol. The placement of the panel stays on this side: it is the
// place of the picture, not something the far machine has to know.
export function toRustDeskEvents(command: Command, options: RustDeskOptions = {}): RustDeskEvent[] {
  switch (command.kind) {
    case 'key': {
      const modifiers = command.modifiers.map((modifier) => MODIFIER_CONTROL[modifier]);
      // A key that has a name of its own in the protocol travels under that name, whatever the layout calls it: the
      // space bar, Return, the arrows. Every other key is a character, and the peer puts it on its own layout.
      const control = CODE_CONTROL[command.code];
      if (control !== undefined) return [namedEvent(control, modifiers)];
      return command.char.length === 1 ? [characterEvent(command.char, modifiers)] : [];
    }
    case 'chord':
      return chordEvents(command.keys, options);
    case 'mouse':
      // A trackpad moves the pointer by a difference: the peer adds it to where the pointer stands.
      return [mouseEvent(MOUSE_TYPE_MOVE_RELATIVE, command.dx, command.dy)];
    case 'button': {
      const button = command.button === 'left' ? MOUSE_BUTTON_LEFT : command.button === 'right' ? MOUSE_BUTTON_RIGHT : MOUSE_BUTTON_WHEEL;
      return [mouseEvent(mouseMask(button, command.down ? MOUSE_TYPE_DOWN : MOUSE_TYPE_UP), 0, 0)];
    }
    case 'scroll':
      // The wheel of the protocol: the steps travel as the movement of the wheel, not as a button.
      return [mouseEvent(MOUSE_TYPE_WHEEL, 0, command.steps)];
    case 'monitor':
      // The screen of the far machine is counted from one, as the client counts it.
      return [{ messageType: 'misc', misc: { switchDisplay: { display: command.index } } }];
    case 'placement':
    case 'recenter':
      return [];
  }
}
