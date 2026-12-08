'use client';

import type { ReactNode } from 'react';
import type { Modifier } from '../features/vr-desk/commands';
import type { ControlDesk } from '../features/vr-desk/desk';
import {
  ARROW_KEYS, CHORDS, FUNCTION_KEYS, MODIFIER_KEYS, ROWS, SPACE_KEY, labelFor, type KeyDef,
} from '../features/vr-desk/keyboard';

// The arrow is drawn, not taken from a typeface: the typefaces of a system print ← → thin and ↑ ↓ bold.
const ARROW_PATHS: Record<string, string> = {
  ArrowLeft: 'M14 8H3M7 4L3 8l4 4',
  ArrowDown: 'M8 2v11M4 10l4 4 4-4',
  ArrowUp: 'M8 14V3M4 7l4-4 4 4',
  ArrowRight: 'M2 8h11M10 4l4 4-4 4',
};

// The counts of keys of the first half of every row on a phone. The cuts stand where two hands would type: every
// line is full, a wide key takes the columns of two keys, the space bar takes three, and no line ends short of
// the edge of the row.
const PHONE_CUTS: Record<string, number> = { function: 7, row0: 7, row1: 6, row2: 7, row3: 7 };

// The keyboard of the far machine, drawn from the layout as data. Every key shows the level that is on: with the
// sticky shift a letter stands in capitals, with AltGr the keys show their third character. The arrow keys show
// their arrow and name themselves in full to the screen reader.
export function DeskKeyboard({ desk, modifiers }: { desk: ControlDesk; modifiers: readonly Modifier[] }) {
  const shift = modifiers.includes('shift');
  const altGr = modifiers.includes('altGr');
  const label = (key: KeyDef): string => labelFor(key, shift, altGr);

  // The room of a key in columns: one for a letter, two for a wide key of the layout, three for the space bar.
  const units = (keys: readonly KeyDef[]): number =>
    keys.reduce((sum, key) => sum + (key.code === SPACE_KEY.code ? 3 : key.wide === true ? 2 : 1), 0);

  // One half of a row. It names the units it holds, so its grid is as wide as its line is: no half stretches
  // its keys over columns that stand empty.
  const half = (keys: readonly KeyDef[]): ReactNode => (
    <div className="desk-half" data-units={units(keys)}>
      {keys.map(keyButton)}
    </div>
  );

  const keyButton = (key: KeyDef): ReactNode => (
    <button
      type="button"
      key={key.code}
      className={key.code === SPACE_KEY.code ? 'key key-wide key-space' : key.wide ? 'key key-wide' : 'key'}
      onClick={() => desk.pressKey(key)}
    >
      {/* The space bar types a character nobody sees; its name is what the key shows. */}
      {key.code === SPACE_KEY.code ? 'Leertaste' : label(key)}
    </button>
  );

  const arrows = (
    <div className="desk-arrows">
      {ARROW_KEYS.map((key) => (
        <button type="button" key={key.code} className="key key-icon" aria-label={key.base} onClick={() => desk.pressKey(key)}>
          <svg
            viewBox="0 0 16 16"
            width="14"
            height="14"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
            focusable="false"
          >
            <path d={ARROW_PATHS[key.code] ?? ''} />
          </svg>
        </button>
      ))}
    </div>
  );

  return (
    <div className="desk-keys">
      <div className="desk-row" data-row="function">
        {half(FUNCTION_KEYS.slice(0, 7))}
        {half(FUNCTION_KEYS.slice(7))}
      </div>
      {ROWS.map((row, index) => {
        const cut = PHONE_CUTS[row[0].code] ?? Math.ceil(row.length / 2);
        const isBottomRow = index === ROWS.length - 1;
        return (
          <div className="desk-row" data-row={`row${index}`} key={row[0].code}>
            {half(row.slice(0, cut))}
            {/* The space bar stands at the end of the bottom row, under the keys it spaces, as the keyboard
                places it: wide keys of the layout take two columns on the phone, and it takes three. */}
            {half(isBottomRow ? [...row.slice(cut), SPACE_KEY] : row.slice(cut))}
            {isBottomRow ? arrows : null}
          </div>
        );
      })}
      <div className="desk-row" data-row="modifiers">
        <div
          className="desk-half"
          data-units={MODIFIER_KEYS.reduce((sum, { modifier }) => sum + (modifier === 'shift' || modifier === 'win' ? 2 : 1), 0)}
        >
          {MODIFIER_KEYS.map(({ modifier, label: name }) => (
            <button
              type="button"
              key={modifier}
              className={modifier === 'shift' || modifier === 'win' ? 'key key-wide' : 'key'}
              aria-pressed={modifiers.includes(modifier)}
              onClick={() => desk.toggleModifier(modifier)}
            >
              {name}
            </button>
          ))}
        </div>
      </div>
      <div className="desk-row" data-row="chords">
        <div className="desk-half" data-units={CHORDS.length}>
          {CHORDS.map((chord) => (
            <button type="button" key={chord.label} className="key" onClick={() => desk.pressChord(chord)}>
              {chord.label}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
