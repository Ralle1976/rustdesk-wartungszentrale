"use client";

import { useRef, type PointerEvent as ReactPointerEvent } from "react";
import type { ControlDesk } from "../features/vr-desk/desk";

// The trackpad: a drag moves the pointer of the far machine in relative steps. The rest of the rounding stays in
// the last position, so a slow diagonal does not lose its direction, and the capture keeps the drag on the pad.
export function DeskTrackpad({ desk }: { desk: ControlDesk }) {
  const last = useRef<{ x: number; y: number } | null>(null);

  const down = (event: ReactPointerEvent<HTMLDivElement>): void => {
    event.currentTarget.setPointerCapture(event.pointerId);
    last.current = { x: event.clientX, y: event.clientY };
  };

  const move = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const from = last.current;
    if (from === null) return;
    const dx = Math.trunc(event.clientX - from.x);
    const dy = Math.trunc(event.clientY - from.y);
    if (dx === 0 && dy === 0) return;
    last.current = { x: from.x + dx, y: from.y + dy };
    desk.moveMouse(dx, dy);
  };

  const up = (): void => {
    last.current = null;
  };

  // A mouse button is held, not clicked: down on the press, up on the release and on the way out of the button.
  const hold = (button: "left" | "right" | "middle") => ({
    onPointerDown: () => desk.pressButton(button, true),
    onPointerUp: () => desk.pressButton(button, false),
    onPointerLeave: () => desk.pressButton(button, false),
  });

  // The pad and the two groups of buttons are one box: beside the keyboard it is one item. Where the width
  // allows it the buttons stand beside the pad, three of the mouse over each other and two of scrolling next to
  // each other; on a phone they move under it.
  return (
    <div className="desk-pad-box">
      {/* The pad names itself and says what a drag does; the reading of it stays with the label. */}
      <div
        className="desk-pad"
        aria-label="Tastfeld"
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
      >
        <span className="desk-pad-title" aria-hidden="true">
          Tastfeld
        </span>
        <span className="desk-pad-hint" aria-hidden="true">
          Zeiger durch Ziehen bewegen
        </span>
      </div>
      {/* The buttons of the mouse and the two of scrolling are groups of their own: a line breaks between
          groups, never inside one. */}
      <div className="desk-pad-buttons">
        <div
          className="desk-row desk-group desk-mouse"
          role="group"
          aria-label="Maustasten"
        >
          <button type="button" className="key" {...hold("left")}>
            Linke Maustaste
          </button>
          <button type="button" className="key" {...hold("right")}>
            Rechte Maustaste
          </button>
          <button type="button" className="key" {...hold("middle")}>
            Mittlere Maustaste
          </button>
        </div>
        <div
          className="desk-row desk-group desk-scroll"
          role="group"
          aria-label="Scrollen"
        >
          <button type="button" className="key" onClick={() => desk.scroll(3)}>
            Scrollen ↑
          </button>
          <button type="button" className="key" onClick={() => desk.scroll(-3)}>
            Scrollen ↓
          </button>
        </div>
      </div>
    </div>
  );
}
