import { describe, expect, it } from 'vitest';
// The module and the test runner both call their function "describe": the one of the module is the line of the
// protocol, and the test names it what it is.
import { describe as line } from './commands';

describe('commands', () => {
  it('describe_namesACharacterKey', () => {
    expect(line({ kind: 'key', code: 'BracketLeft', char: 'ü', modifiers: [] })).toBe('Taste: ü');
  });

  it('describe_namesTheModifiersOfAKey', () => {
    expect(line({ kind: 'key', code: 'KeyA', char: 'A', modifiers: ['shift'] })).toBe('Taste: A (Umschalt)');
    expect(line({ kind: 'key', code: 'KeyQ', char: '@', modifiers: ['altGr'] })).toBe('Taste: @ (AltGr)');
    expect(line({ kind: 'key', code: 'KeyA', char: 'a', modifiers: ['ctrl', 'alt'] })).toBe('Taste: a (Strg+Alt)');
  });

  it('describe_namesTheSpaceBarInsteadOfNothing', () => {
    expect(line({ kind: 'key', code: 'Space', char: ' ', modifiers: ['shift'] })).toBe('Leertaste');
  });

  it('describe_namesTheKeysThatAreNotACharacter', () => {
    expect(line({ kind: 'key', code: 'Backspace', char: 'Rücktaste', modifiers: [] })).toBe('Rücktaste');
    expect(line({ kind: 'key', code: 'Enter', char: 'Eingabe', modifiers: [] })).toBe('Eingabetaste');
    expect(line({ kind: 'key', code: 'Tab', char: 'Tab', modifiers: ['ctrl'] })).toBe('Tabulator (Strg)');
    expect(line({ kind: 'key', code: 'ArrowLeft', char: 'Pfeil links', modifiers: [] })).toBe('Pfeiltaste links');
    expect(line({ kind: 'key', code: 'ArrowUp', char: 'Pfeil hoch', modifiers: ['shift'] })).toBe('Pfeiltaste hoch (Umschalt)');
  });

  it('describe_namesAChord', () => {
    expect(line({ kind: 'chord', label: 'Strg+Alt+Entf', keys: ['ControlLeft', 'AltLeft', 'Delete'] })).toBe('Kürzel: Strg+Alt+Entf');
  });

  it('describe_showsAMovementWithItsDirection', () => {
    expect(line({ kind: 'mouse', dx: 12, dy: -4 })).toBe('Maus bewegt (+12, −4)');
    expect(line({ kind: 'mouse', dx: 0, dy: 7 })).toBe('Maus bewegt (0, +7)');
  });

  it('describe_namesTheButtonsAndTheirStep', () => {
    expect(line({ kind: 'button', button: 'left', down: true })).toBe('Linke Maustaste gedrückt');
    expect(line({ kind: 'button', button: 'left', down: false })).toBe('Linke Maustaste losgelassen');
    expect(line({ kind: 'button', button: 'right', down: true })).toBe('Rechte Maustaste gedrückt');
    expect(line({ kind: 'button', button: 'middle', down: false })).toBe('Mittlere Maustaste losgelassen');
  });

  it('describe_countsTheScrollSteps', () => {
    expect(line({ kind: 'scroll', steps: 3 })).toBe('Gescrollt (+3)');
    expect(line({ kind: 'scroll', steps: -3 })).toBe('Gescrollt (−3)');
  });

  it('describe_namesMonitorPlacementAndTheWayHome', () => {
    expect(line({ kind: 'monitor', index: 2 })).toBe('Monitor 2 gewählt');
    expect(line({ kind: 'placement', distance: 4, size: 3 })).toBe('Abstand 4, Größe 3');
    expect(line({ kind: 'recenter' })).toBe('Zentriert');
  });
});
