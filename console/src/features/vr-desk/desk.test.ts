import { beforeEach, describe, expect, it } from 'vitest';
import type { Command } from './commands';
import { ControlDesk } from './desk';
import { BACKSPACE_KEY, CHORDS, ENTER_KEY, KEY_ROWS, TAB_KEY, type KeyDef } from './keyboard';

// Three keys of the real layout, read by their codes: a letter, the letter of the capitals, and the ü of the German
// layout — where a key stands in its row moves whenever a key is added.
const byCode = (code: string): KeyDef => {
  const found = KEY_ROWS.flat().find((key) => key.code === code);
  if (found === undefined) throw new Error(`no key with the code ${code}`);
  return found;
};
const keyA = byCode('KeyA');
const keyQ = byCode('KeyQ');
const keyUmlaut = byCode('BracketLeft');

let sent: Command[];
let desk: ControlDesk;

beforeEach(() => {
  sent = [];
  desk = new ControlDesk((command) => sent.push(command));
});

describe('ControlDesk', () => {
  it('pressKey_sendsTheCharacterAndLetsTheOneShotGo', () => {
    desk.toggleModifier('shift');
    desk.pressKey(keyA);
    expect(sent).toEqual([{ kind: 'key', code: 'KeyA', char: 'A', modifiers: ['shift'] }]);
    // The shift was for one key: the next one writes small again, and the bar shows it.
    desk.pressKey(keyA);
    expect(sent[1]).toEqual({ kind: 'key', code: 'KeyA', char: 'a', modifiers: [] });
    expect(desk.state().modifiers).toEqual([]);
  });

  it('pressKey_keepsCtrlUntilTheBarSwitchesItOff', () => {
    desk.toggleModifier('ctrl');
    desk.pressKey(keyA);
    desk.pressKey(keyA);
    expect(sent).toEqual([
      { kind: 'key', code: 'KeyA', char: 'a', modifiers: ['ctrl'] },
      { kind: 'key', code: 'KeyA', char: 'a', modifiers: ['ctrl'] },
    ]);
    expect(desk.state().modifiers).toEqual(['ctrl']);
  });

  it('pressKey_takesAltGrOverShiftAndLetsBothGo', () => {
    desk.toggleModifier('shift');
    desk.toggleModifier('altGr');
    desk.pressKey(keyQ);
    expect(sent).toEqual([{ kind: 'key', code: 'KeyQ', char: '@', modifiers: ['shift', 'altGr'] }]);
    expect(desk.state().modifiers).toEqual([]);
  });

  it('pressKey_writesTheUmlautInCapitals', () => {
    desk.toggleModifier('shift');
    desk.pressKey(keyUmlaut);
    expect(sent).toEqual([{ kind: 'key', code: 'BracketLeft', char: 'Ü', modifiers: ['shift'] }]);
  });

  it('pressKey_sendsTheNamedKeysUnderTheirCodeAndTheirName', () => {
    desk.pressKey(TAB_KEY);
    desk.pressKey(BACKSPACE_KEY);
    desk.pressKey(ENTER_KEY);
    desk.pressKey(byCode('ArrowUp'));
    desk.pressKey(byCode('ArrowLeft'));
    expect(sent).toEqual([
      { kind: 'key', code: 'Tab', char: 'Tab', modifiers: [] },
      { kind: 'key', code: 'Backspace', char: 'Rücktaste', modifiers: [] },
      { kind: 'key', code: 'Enter', char: 'Eingabe', modifiers: [] },
      { kind: 'key', code: 'ArrowUp', char: 'Pfeil hoch', modifiers: [] },
      { kind: 'key', code: 'ArrowLeft', char: 'Pfeil links', modifiers: [] },
    ]);
  });

  it('pressKey_keepsTheNameOfAKeyUnderShiftAndLetsShiftGo', () => {
    // Shift makes a capital of a letter; of a key that has a name it makes nothing, and lets go all the same.
    desk.toggleModifier('shift');
    desk.pressKey(BACKSPACE_KEY);
    expect(sent).toEqual([{ kind: 'key', code: 'Backspace', char: 'Rücktaste', modifiers: ['shift'] }]);
    expect(desk.state().modifiers).toEqual([]);
  });

  it('toggleModifier_movesTheStateAndSendsNothing', () => {
    desk.toggleModifier('win');
    expect(sent).toEqual([]);
    expect(desk.state().modifiers).toEqual(['win']);
    desk.toggleModifier('win');
    expect(sent).toEqual([]);
    expect(desk.state().modifiers).toEqual([]);
  });

  it('state_sortsTheModifiersInTheOrderOfTheBar', () => {
    desk.toggleModifier('win');
    desk.toggleModifier('shift');
    desk.toggleModifier('alt');
    expect(desk.state().modifiers).toEqual(['shift', 'alt', 'win']);
  });

  it('pressChord_sendsTheKeysTogether', () => {
    desk.pressChord(CHORDS[0]);
    expect(sent).toEqual([{ kind: 'chord', label: 'Strg+Alt+Entf', keys: ['ControlLeft', 'AltLeft', 'Delete'] }]);
  });

  it('selectMonitor_stopsAtTheEndsOfTheRow', () => {
    desk.selectMonitor(3);
    expect(sent).toEqual([{ kind: 'monitor', index: 3 }]);
    expect(desk.state().monitor).toBe(3);
    desk.selectMonitor(9);
    expect(sent[1]).toEqual({ kind: 'monitor', index: 4 });
    expect(desk.state().monitor).toBe(4);
    desk.selectMonitor(0);
    expect(sent[2]).toEqual({ kind: 'monitor', index: 1 });
    expect(desk.state().monitor).toBe(1);
  });

  it('selectMonitor_countsTheScreensTheDeskWasBuiltWith', () => {
    const wide = new ControlDesk((command) => sent.push(command), 8);
    wide.selectMonitor(8);
    expect(sent).toEqual([{ kind: 'monitor', index: 8 }]);
    wide.selectMonitor(9);
    expect(sent[1]).toEqual({ kind: 'monitor', index: 8 });
  });

  it('moveMouse_ignoresAMovementToNowhere', () => {
    desk.moveMouse(0, 0);
    desk.moveMouse(0.4, -0.4);
    expect(sent).toEqual([]);
    desk.moveMouse(12.4, -4.2);
    expect(sent).toEqual([{ kind: 'mouse', dx: 12, dy: -4 }]);
  });

  it('pressButtonAndScroll_goOutAsTheyAre', () => {
    desk.pressButton('left', true);
    desk.pressButton('left', false);
    desk.pressButton('right', true);
    desk.scroll(-3);
    expect(sent).toEqual([
      { kind: 'button', button: 'left', down: true },
      { kind: 'button', button: 'left', down: false },
      { kind: 'button', button: 'right', down: true },
      { kind: 'scroll', steps: -3 },
    ]);
  });

  it('placement_walksInFiveStepsAndNeverFurther', () => {
    expect(desk.state()).toMatchObject({ distance: 3, size: 3 });
    desk.setDistance(7);
    expect(sent).toEqual([{ kind: 'placement', distance: 5, size: 3 }]);
    desk.setSize(0);
    expect(sent[1]).toEqual({ kind: 'placement', distance: 5, size: 1 });
    expect(desk.state()).toMatchObject({ distance: 5, size: 1 });
  });

  it('recenter_bringsThePanelHomeAndEmptiesTheBar', () => {
    desk.toggleModifier('ctrl');
    desk.setDistance(5);
    desk.setSize(1);
    desk.recenter();
    expect(desk.state()).toMatchObject({ distance: 3, size: 3, modifiers: [] });
    expect(sent[sent.length - 1]).toEqual({ kind: 'recenter' });
  });

  it('subscribe_hearsEveryStepAndStopsOnItsOwn', () => {
    let heard = 0;
    const unsubscribe = desk.subscribe(() => { heard += 1; });
    desk.toggle();
    expect(heard).toBe(1);
    expect(desk.state().enabled).toBe(true);
    unsubscribe();
    desk.toggle();
    expect(heard).toBe(1);
    expect(desk.state().enabled).toBe(false);
  });

  it('dispose_silencesTheDeskForGood', () => {
    let heard = 0;
    desk.subscribe(() => { heard += 1; });
    desk.dispose();
    desk.pressKey(keyA);
    desk.selectMonitor(2);
    desk.recenter();
    // Zero leak: no subscriber hears anything, and the sink stays dry.
    expect(heard).toBe(0);
    expect(sent).toEqual([]);
  });
});
