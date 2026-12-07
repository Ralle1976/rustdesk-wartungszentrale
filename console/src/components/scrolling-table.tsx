'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';

// A table that is wider than its place scrolls sideways. The line above says so only while that is true: whether it
// is depends on the content and on the width of the place, not on the width of the window alone, so it is measured.
// The table is observed as well, because fewer rows after a search can make it narrow enough to fit.
export function ScrollingTable({ className, children }: { className?: string; children: ReactNode }) {
  const frame = useRef<HTMLDivElement>(null);
  const [overflows, setOverflows] = useState(false);

  useEffect(() => {
    const element = frame.current;
    if (!element) return;
    // The style sheet decides whether a list scrolls at all; up to 720px the lists are blocks that wrap instead.
    const measure = (): void => {
      const scrollable = getComputedStyle(element).overflowX !== 'visible';
      setOverflows(scrollable && element.scrollWidth > element.clientWidth + 1);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    for (const table of element.children) observer.observe(table);
    return () => observer.disconnect();
  }, []);

  return (
    <>
      {overflows ? <p className="scroll-hint">Tabelle seitlich scrollbar →</p> : null}
      <div ref={frame} className={className === undefined ? 'table-scroll' : `table-scroll ${className}`}>
        {children}
      </div>
    </>
  );
}
