'use client';

import type { ControlDesk } from '../features/vr-desk/desk';

// The screens of the far machine: one of them shows the picture, and the pressed button is it.
export function DeskMonitors({ desk, monitors, monitor }: { desk: ControlDesk; monitors: number; monitor: number }) {
  return (
    <div className="desk-row desk-monitors">
      {Array.from({ length: monitors }, (_, index) => index + 1).map((number) => (
        <button type="button" key={number} className="key" aria-pressed={monitor === number} onClick={() => desk.selectMonitor(number)}>
          Monitor {number}
        </button>
      ))}
    </div>
  );
}
