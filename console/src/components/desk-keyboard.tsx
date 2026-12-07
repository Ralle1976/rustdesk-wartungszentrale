'use client';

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

// The keyboard of the far machine, drawn from the layout as data. Every key shows the level that is on: with the
// sticky shift a letter stands in capitals, with AltGr the keys show their third character. The arrow keys show
// their arrow and name themselves in full to the screen reader.
export function DeskKeyboard({ desk, modifiers }: { desk: ControlDesk; modifiers: readonly Modifier[] }) {
  const shift = modifiers.includes('shift');
  const altGr = modifiers.includes('altGr');
  const label = (key: KeyDef): string => labelFor(key, shift, altGr);
  // A row names itself in data-row: on a phone the long rows break into lines of keys, and every line ends at
  // the edge of the row.
  return (
    <div className="desk-keys">
      <div className="desk-row" data-row="function">
        {FUNCTION_KEYS.map((key) => (
          <button type="button" key={key.code} className="key" onClick={() => desk.pressKey(key)}>
            {label(key)}
          </button>
        ))}
      </div>
      {ROWS.map((row, index) => (
        <div className="desk-row" data-row={`row${index}`} key={row[0].code}>
          {row.map((key) => (
            <button type="button" key={key.code} className={key.wide ? 'key key-wide' : 'key'} onClick={() => desk.pressKey(key)}>
              {label(key)}
            </button>
          ))}
          {/* The arrows close the last row of letters: where the width allows it they are its last four keys,
              on a phone they have a line of their own under it. */}
          {index === ROWS.length - 1 ? (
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
          ) : null}
        </div>
      ))}
      <div className="desk-row desk-modifiers">
        {MODIFIER_KEYS.map(({ modifier, label: name }) => (
          <button type="button" key={modifier} className="key" aria-pressed={modifiers.includes(modifier)} onClick={() => desk.toggleModifier(modifier)}>
            {name}
          </button>
        ))}
      </div>
      <div className="desk-row" data-row="chords">
        {CHORDS.map((chord) => (
          <button type="button" key={chord.label} className="key" onClick={() => desk.pressChord(chord)}>
            {chord.label}
          </button>
        ))}
        <button type="button" className="key key-wide" onClick={() => desk.pressKey(SPACE_KEY)}>Leertaste</button>
      </div>
    </div>
  );
}
