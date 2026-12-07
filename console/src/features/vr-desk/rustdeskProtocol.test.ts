import { describe, expect, it } from 'vitest';
import { KEY_ROWS } from './keyboard';
import {
  CONTROL_KEYS,
  MOUSE_BUTTON_LEFT,
  MOUSE_BUTTON_RIGHT,
  MOUSE_BUTTON_WHEEL,
  MOUSE_TYPE_DOWN,
  MOUSE_TYPE_MOVE_RELATIVE,
  MOUSE_TYPE_UP,
  MOUSE_TYPE_WHEEL,
  mouseMask,
  toRustDeskEvents,
  type RustDeskControlKey,
  type RustDeskKeyEvent,
} from './rustdeskProtocol';

// The tests read the layout by the codes of a real keyboard, not by positions that move with every row.
const byCode = (code: string) => {
  const found = KEY_ROWS.flat().find((key) => key.code === code);
  if (found === undefined) throw new Error(`no key with the code ${code}`);
  return found;
};

const keyEvent = (command: Parameters<typeof toRustDeskEvents>[0]): RustDeskKeyEvent => {
  const events = toRustDeskEvents(command);
  const first = events[0];
  if (first === undefined || first.messageType !== 'keyEvent') throw new Error('not a key event');
  return first.keyEvent;
};

describe('rustdeskProtocol', () => {
  it('controlKeys_countAsTheProtoCountsThem', () => {
    // The numbers of libs/base/protos/message.proto. A gateway encodes the field from them.
    expect(CONTROL_KEYS.Alt).toBe(1);
    expect(CONTROL_KEYS.Backspace).toBe(2);
    expect(CONTROL_KEYS.Control).toBe(4);
    expect(CONTROL_KEYS.Delete).toBe(5);
    expect(CONTROL_KEYS.Escape).toBe(8);
    expect(CONTROL_KEYS.F1).toBe(9);
    expect(CONTROL_KEYS.F12).toBe(12);
    expect(CONTROL_KEYS.Meta).toBe(23);
    expect(CONTROL_KEYS.Shift).toBe(29);
    expect(CONTROL_KEYS.Space).toBe(30);
    expect(CONTROL_KEYS.Tab).toBe(31);
    expect(CONTROL_KEYS.RAlt).toBe(75);
    expect(CONTROL_KEYS.CtrlAltDel).toBe(100);
    expect(CONTROL_KEYS.LockScreen).toBe(101);
  });

  it('aCharacter_goesAsTheCharacterOfThePeer', () => {
    const event = keyEvent({ kind: 'key', code: 'BracketLeft', char: 'ü', modifiers: [] });
    expect(event).toMatchObject({ unicode: 252, chr: 0, press: true, down: false, modifiers: [], mode: 'Translate' });
  });

  it('aCapital_carriesTheShiftAsAModifier', () => {
    const event = keyEvent({ kind: 'key', code: 'KeyA', char: 'A', modifiers: ['shift'] });
    expect(event.modifiers).toEqual(['Shift']);
    expect(event.unicode).toBe(65);
  });

  it('altGr_travelsAsTheRightAlt', () => {
    const event = keyEvent({ kind: 'key', code: 'KeyQ', char: '@', modifiers: ['altGr'] });
    expect(event.modifiers).toEqual(['RAlt']);
    expect(event.unicode).toBe(64);
  });

  it('theWindowKey_travelsAsMeta', () => {
    const event = keyEvent({ kind: 'key', code: 'KeyA', char: 'a', modifiers: ['win'] });
    expect(event.modifiers).toEqual(['Meta']);
  });

  it('theNamedKeys_keepTheirName', () => {
    expect(keyEvent({ kind: 'key', code: 'Escape', char: 'Esc', modifiers: [] })).toMatchObject({ controlKey: 'Escape', mode: 'Legacy' });
    expect(keyEvent({ kind: 'key', code: 'F5', char: 'F5', modifiers: [] })).toMatchObject({ controlKey: 'F5' });
    expect(keyEvent({ kind: 'key', code: 'Delete', char: 'Entf', modifiers: [] })).toMatchObject({ controlKey: 'Delete' });
    expect(keyEvent({ kind: 'key', code: 'Space', char: ' ', modifiers: [] })).toMatchObject({ controlKey: 'Space' });
  });

  it('backspaceEnterTabAndTheArrows_travelUnderTheNameOfTheProtocol', () => {
    // Enter is Return in the protocol, and the four arrows are named by their direction.
    const named: [string, string, RustDeskControlKey][] = [
      ['Backspace', 'Rücktaste', 'Backspace'],
      ['Enter', 'Eingabe', 'Return'],
      ['ArrowLeft', 'Pfeil links', 'LeftArrow'],
      ['ArrowDown', 'Pfeil runter', 'DownArrow'],
      ['ArrowUp', 'Pfeil hoch', 'UpArrow'],
      ['ArrowRight', 'Pfeil rechts', 'RightArrow'],
    ];
    for (const [code, name, controlKey] of named) {
      expect(keyEvent({ kind: 'key', code, char: name, modifiers: [] }), code).toMatchObject({ controlKey, mode: 'Legacy' });
    }
    // Tab with Ctrl: the modifier travels with the name, as with every key that has one.
    expect(keyEvent({ kind: 'key', code: 'Tab', char: 'Tab', modifiers: ['ctrl'] })).toMatchObject({
      controlKey: 'Tab', modifiers: ['Control'], mode: 'Legacy',
    });
  });

  it('theFunctionKeys_runFromF1ToF12', () => {
    const names = ['F1', 'F2', 'F3', 'F4', 'F5', 'F6', 'F7', 'F8', 'F9', 'F10', 'F11', 'F12'];
    for (const name of names) {
      expect(keyEvent({ kind: 'key', code: name, char: name, modifiers: [] }).controlKey).toBe(name);
    }
  });

  it('ctrlAltDel_goesAsOneKeyToWindows', () => {
    const events = toRustDeskEvents({ kind: 'chord', label: 'Strg+Alt+Entf', keys: ['ControlLeft', 'AltLeft', 'Delete'] }, { peerPlatform: 'Windows' });
    expect(events).toEqual([{ messageType: 'keyEvent', keyEvent: { down: true, press: false, controlKey: 'CtrlAltDel', modifiers: [], mode: 'Legacy' } }]);
  });

  it('ctrlAltDel_goesAsDeleteWithModifiersToOtherPlatforms', () => {
    const events = toRustDeskEvents({ kind: 'chord', label: 'Strg+Alt+Entf', keys: ['ControlLeft', 'AltLeft', 'Delete'] }, { peerPlatform: 'Linux' });
    expect(events[0]).toMatchObject({ messageType: 'keyEvent', keyEvent: { controlKey: 'Delete', modifiers: ['Control', 'Alt'], press: true } });
  });

  it('altTab_goesAsTabWithTheAltModifier', () => {
    const events = toRustDeskEvents({ kind: 'chord', label: 'Alt+Tab', keys: ['AltLeft', 'Tab'] });
    expect(events[0]).toMatchObject({ messageType: 'keyEvent', keyEvent: { controlKey: 'Tab', modifiers: ['Alt'], press: true } });
  });

  it('winD_goesAsTheLetterWithTheMetaModifier', () => {
    const events = toRustDeskEvents({ kind: 'chord', label: 'Win+D', keys: ['MetaLeft', 'KeyD'] });
    // The small letter, because Win+D shows the desktop and Win+Shift+D does not.
    expect(events[0]).toMatchObject({ messageType: 'keyEvent', keyEvent: { unicode: 100, modifiers: ['Meta'], press: true } });
  });

  it('winL_goesAsTheLetterWithTheMetaModifier', () => {
    const events = toRustDeskEvents({ kind: 'chord', label: 'Win+L', keys: ['MetaLeft', 'KeyL'] });
    expect(events[0]).toMatchObject({ messageType: 'keyEvent', keyEvent: { unicode: 108, modifiers: ['Meta'] } });
  });

  it('thePointerMovesAsADifference', () => {
    const events = toRustDeskEvents({ kind: 'mouse', dx: 12, dy: -4 });
    expect(events[0]).toEqual({ messageType: 'mouseEvent', mouseEvent: { mask: MOUSE_TYPE_MOVE_RELATIVE, x: 12, y: -4, modifiers: [] } });
  });

  it('theButtonsUseTheMaskOfTheProtocol', () => {
    // The mask is the button shifted by three and the kind of the event in the low bits.
    expect(mouseMask(MOUSE_BUTTON_LEFT, MOUSE_TYPE_DOWN)).toBe(9);
    expect(mouseMask(MOUSE_BUTTON_LEFT, MOUSE_TYPE_UP)).toBe(10);
    expect(mouseMask(MOUSE_BUTTON_RIGHT, MOUSE_TYPE_DOWN)).toBe(17);
    // The wheel of the protocol is the middle button of the hand.
    expect(mouseMask(MOUSE_BUTTON_WHEEL, MOUSE_TYPE_DOWN)).toBe(33);
  });

  it('theMiddleButton_isTheWheelOfTheProtocol', () => {
    const events = toRustDeskEvents({ kind: 'button', button: 'middle', down: true });
    expect(events[0]).toMatchObject({ mouseEvent: { mask: mouseMask(MOUSE_BUTTON_WHEEL, MOUSE_TYPE_DOWN) } });
  });

  it('theScroll_goesAsTheWheel', () => {
    const events = toRustDeskEvents({ kind: 'scroll', steps: -3 });
    expect(events[0]).toEqual({ messageType: 'mouseEvent', mouseEvent: { mask: MOUSE_TYPE_WHEEL, x: 0, y: -3, modifiers: [] } });
  });

  it('theScreen_isSwitchedWithTheNumberThePersonCounts', () => {
    const events = toRustDeskEvents({ kind: 'monitor', index: 3 });
    expect(events[0]).toEqual({ messageType: 'misc', misc: { switchDisplay: { display: 3 } } });
  });

  it('thePlacementOfThePanel_staysOnThisSide', () => {
    expect(toRustDeskEvents({ kind: 'placement', distance: 4, size: 2 })).toEqual([]);
    expect(toRustDeskEvents({ kind: 'recenter' })).toEqual([]);
  });

  it('everyKeyOfTheLayout_hasAWireForm', () => {
    // The layout is the contract: every key of it must be sendable, or a technician hits a dead button — the named
    // keys of the rows and the arrows at their end included.
    for (const key of KEY_ROWS.flat()) {
      const events = toRustDeskEvents({ kind: 'key', code: key.code, char: key.base, modifiers: [] });
      expect(events.length, `the key ${key.code} has no wire form`).toBe(1);
    }
  });

  it('theUmlautsAndTheSpecialCharacters_keepTheirCharacter', () => {
    expect(keyEvent({ kind: 'key', code: 'Semicolon', char: 'ö', modifiers: [] }).unicode).toBe(246);
    expect(keyEvent({ kind: 'key', code: 'Quote', char: 'ä', modifiers: [] }).unicode).toBe(228);
    expect(keyEvent({ kind: 'key', code: 'Minus', char: 'ß', modifiers: [] }).unicode).toBe(223);
    expect(keyEvent({ kind: 'key', code: 'IntlBackslash', char: '|', modifiers: ['altGr'] }).unicode).toBe(124);
  });

  it('theKeyOfTheLayout_isTheOneTheDeskSends', () => {
    // The desk and the protocol read the same layout, so the code of a key is the same on both sides.
    expect(byCode('BracketLeft').base).toBe('ü');
  });
});
