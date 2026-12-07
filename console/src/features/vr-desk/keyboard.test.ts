import { describe, expect, it } from 'vitest';
import {
  ARROW_KEYS, BACKSPACE_KEY, CHORDS, ENTER_KEY, FUNCTION_KEYS, KEY_ROWS, MODIFIER_KEYS, ROWS, TAB_KEY, charFor, labelFor,
  type KeyDef,
} from './keyboard';

// The tests read the layout by the codes of a real keyboard, not by positions that move with every row.
const byCode = (code: string): KeyDef => {
  const found = [...ROWS.flat(), ...FUNCTION_KEYS].find((key) => key.code === code);
  if (found === undefined) throw new Error(`no key with the code ${code}`);
  return found;
};

describe('keyboard', () => {
  it('rows_spellQwertzInTheSecondRow', () => {
    expect(ROWS).toHaveLength(4);
    // The row starts with Tab, as on the keyboard; the letters follow.
    expect(ROWS[1].slice(1, 7).map((key) => key.base)).toEqual(['q', 'w', 'e', 'r', 't', 'z']);
    // The umlauts sit where the German layout puts them, not where an American one would.
    expect(ROWS[1].map((key) => key.base)).toContain('ü');
    expect(ROWS[2].map((key) => key.base)).toContain('ö');
    expect(ROWS[2].map((key) => key.base)).toContain('ä');
    expect(ROWS[0].map((key) => key.base)).toContain('ß');
    expect(ROWS[3][0].base).toBe('<');
  });

  it('rows_carryTheShiftLevelOfTheLayout', () => {
    expect(byCode('Backquote').shift).toBe('°');
    expect(byCode('Digit1').shift).toBe('!');
    expect(byCode('Digit2').shift).toBe('"');
    expect(byCode('Digit3').shift).toBe('§');
    expect(byCode('Digit4').shift).toBe('$');
    expect(byCode('Digit5').shift).toBe('%');
    expect(byCode('Digit6').shift).toBe('&');
    expect(byCode('Digit7').shift).toBe('/');
    expect(byCode('Digit8').shift).toBe('(');
    expect(byCode('Digit9').shift).toBe(')');
    expect(byCode('Digit0').shift).toBe('=');
    expect(byCode('Minus').shift).toBe('?');
    expect(byCode('Equal').shift).toBe('`');
    expect(byCode('BracketRight').shift).toBe('*');
    expect(byCode('Backslash').shift).toBe("'");
    expect(byCode('IntlBackslash').shift).toBe('>');
    expect(byCode('Comma').shift).toBe(';');
    expect(byCode('Period').shift).toBe(':');
    expect(byCode('Slash').shift).toBe('_');
  });

  it('rows_carryTheAltGrLevelOfTheLayout', () => {
    expect(byCode('KeyQ').altGr).toBe('@');
    expect(byCode('KeyE').altGr).toBe('€');
    expect(byCode('Digit7').altGr).toBe('{');
    expect(byCode('Digit8').altGr).toBe('[');
    expect(byCode('Digit9').altGr).toBe(']');
    expect(byCode('Digit0').altGr).toBe('}');
    expect(byCode('Minus').altGr).toBe('\\');
    expect(byCode('Digit2').altGr).toBe('²');
    expect(byCode('Digit3').altGr).toBe('³');
    expect(byCode('IntlBackslash').altGr).toBe('|');
  });

  it('charFor_takesAltGrFirst_thenShift_thenTheBase', () => {
    const q = byCode('KeyQ');
    expect(charFor(q, false, false)).toBe('q');
    expect(charFor(q, true, false)).toBe('Q');
    expect(charFor(q, false, true)).toBe('@');
    expect(charFor(q, true, true)).toBe('@');
    // A key without a character of its own on AltGr stays on the level below.
    expect(charFor(byCode('Digit1'), false, true)).toBe('1');
  });

  it('charFor_writesTheUmlautsAndLettersInCapitals', () => {
    expect(charFor(byCode('BracketLeft'), true, false)).toBe('Ü');
    expect(charFor(byCode('Semicolon'), true, false)).toBe('Ö');
    expect(charFor(byCode('Quote'), true, false)).toBe('Ä');
    expect(charFor(byCode('KeyA'), true, false)).toBe('A');
  });

  it('rows_putTabBackspaceAndEnterWhereTheKeyboardHasThem', () => {
    expect(ROWS[0][ROWS[0].length - 1]).toBe(BACKSPACE_KEY);
    expect(ROWS[1][0]).toBe(TAB_KEY);
    expect(ROWS[2][ROWS[2].length - 1]).toBe(ENTER_KEY);
    // Each takes the room of two keys, as on the keyboard.
    for (const key of [TAB_KEY, BACKSPACE_KEY, ENTER_KEY]) {
      expect(key.wide, key.code).toBe(true);
    }
  });

  it('arrowKeys_runLeftDownUpRight', () => {
    expect(ARROW_KEYS.map((key) => key.code)).toEqual(['ArrowLeft', 'ArrowDown', 'ArrowUp', 'ArrowRight']);
  });

  it('theKeysThatAreNotACharacter_keepTheirNameOnEveryLevel', () => {
    // The desk hands the base on as the character of a command: a name, never a letter that passes for typed text.
    for (const key of [TAB_KEY, BACKSPACE_KEY, ENTER_KEY, ...ARROW_KEYS]) {
      expect(key.base.length, key.code).toBeGreaterThan(1);
      expect(charFor(key, false, false), key.code).toBe(key.base);
      expect(charFor(key, true, false), key.code).toBe(key.base);
      expect(charFor(key, false, true), key.code).toBe(key.base);
    }
  });

  it('labelFor_showsTheArrowOfAnArrowKey', () => {
    expect(ARROW_KEYS.map((key) => labelFor(key, false, false))).toEqual(['←', '↓', '↑', '→']);
    // Every other key that is not a character shows its name, whatever level is on.
    expect(labelFor(BACKSPACE_KEY, true, false)).toBe('Rücktaste');
    expect(labelFor(ENTER_KEY, false, false)).toBe('Eingabe');
    expect(labelFor(TAB_KEY, false, false)).toBe('Tab');
  });

  it('keyRows_carryEveryKeyOnce_inRowsAKeyboardCanDraw', () => {
    const codes = KEY_ROWS.flat().map((key) => key.code);
    expect(new Set(codes).size).toBe(codes.length);
    for (const code of ['Tab', 'Backspace', 'Enter', 'ArrowLeft', 'ArrowDown', 'ArrowUp', 'ArrowRight']) {
      expect(codes, code).toContain(code);
    }
    // The arrow keys close the bottom row, left to right.
    expect(KEY_ROWS[KEY_ROWS.length - 1].slice(-4)).toEqual(ARROW_KEYS);
  });

  it('functionKeys_runFromEscThroughTheTwelveToEntf', () => {
    expect(FUNCTION_KEYS).toHaveLength(14);
    expect(FUNCTION_KEYS[0]).toMatchObject({ code: 'Escape', base: 'Esc' });
    expect(FUNCTION_KEYS[13]).toMatchObject({ code: 'Delete', base: 'Entf' });
    expect(FUNCTION_KEYS.slice(1, 13).map((key) => key.base)).toEqual([
      'F1', 'F2', 'F3', 'F4', 'F5', 'F6', 'F7', 'F8', 'F9', 'F10', 'F11', 'F12',
    ]);
  });

  it('chords_carryTheKeysOfTheSystem', () => {
    expect(CHORDS).toEqual([
      { label: 'Strg+Alt+Entf', keys: ['ControlLeft', 'AltLeft', 'Delete'] },
      { label: 'Alt+Tab', keys: ['AltLeft', 'Tab'] },
      { label: 'Win+D', keys: ['MetaLeft', 'KeyD'] },
      { label: 'Win+L', keys: ['MetaLeft', 'KeyL'] },
    ]);
  });

  it('modifierKeys_readInTheLanguageOfThePage', () => {
    expect(MODIFIER_KEYS).toEqual([
      { modifier: 'shift', label: 'Umschalt' },
      { modifier: 'ctrl', label: 'Strg' },
      { modifier: 'alt', label: 'Alt' },
      { modifier: 'altGr', label: 'AltGr' },
      { modifier: 'win', label: 'Win' },
    ]);
  });
});
