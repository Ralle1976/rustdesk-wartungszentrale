'use client';

import { useState } from 'react';
import { JoinedText } from './joined-text';

// The protocol of the desk: the newest line last, as a person reads it while working. It stands in for the answer
// of the far machine until the transport to the RustDesk client exists.
export function DeskLog({ lines, onClear }: { lines: readonly string[]; onClear: () => void }) {
  // Clearing is asked for twice: the protocol is the only record of what the desk did.
  const [asked, setAsked] = useState(false);
  // The list and its buttons are one box: beside the pad it is one item, and the buttons stay under the list.
  return (
    <div className="desk-log-box">
      {/* The protocol names itself, as the pad does on its surface; the reading of the list stays with its label. */}
      <p className="desk-log-title" aria-hidden="true">Protokoll</p>
      <ol className="desk-log" role="log" aria-label="Protokoll" aria-live="polite">
        {lines.map((line, index) => (
          <li key={index}>
            <JoinedText text={line} />
          </li>
        ))}
      </ol>
      {/* An empty list shows nothing at all. This line says that there is a protocol and that nothing is in it. It
          is not a line of the list, which the end-to-end tests count. */}
      {lines.length === 0 ? <p className="desk-log-empty">Noch kein Protokolleintrag</p> : null}
      <div className="desk-row">
        {asked ? (
          <>
            <button
              type="button"
              className="key"
              onClick={() => {
                onClear();
                setAsked(false);
              }}
            >
              Protokoll wirklich leeren
            </button>
            <button type="button" className="key" onClick={() => setAsked(false)}>Protokoll behalten</button>
          </>
        ) : (
          <button type="button" className="key" disabled={lines.length === 0} onClick={() => setAsked(true)}>
            Protokoll leeren
          </button>
        )}
      </div>
    </div>
  );
}
