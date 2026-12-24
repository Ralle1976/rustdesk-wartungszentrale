import type { ReactNode } from 'react';

export type IconName = 'overview' | 'devices' | 'sessions' | 'headset' | 'users' | 'audit' | 'server' | 'groups' | 'refresh' | 'shield' | 'lock' | 'download';

// Drawn inline instead of glyphs such as ◫ or ☍: those change shape with every font and say nothing on their own.
const SHAPES: Record<IconName, ReactNode> = {
  overview: (
    <>
      <rect x="2.5" y="2.5" width="4.5" height="4.5" rx="0.8" />
      <rect x="9" y="2.5" width="4.5" height="4.5" rx="0.8" />
      <rect x="2.5" y="9" width="4.5" height="4.5" rx="0.8" />
      <rect x="9" y="9" width="4.5" height="4.5" rx="0.8" />
    </>
  ),
  devices: (
    <>
      <rect x="2" y="3" width="12" height="8" rx="1.2" />
      <path d="M6 13.5h4M8 11v2.5" />
    </>
  ),
  sessions: (
    <>
      <circle cx="8" cy="8" r="5.5" />
      <path d="M8 4.8V8l2.2 1.7" />
    </>
  ),
  headset: (
    <>
      <path d="M3 10.5V9a5 5 0 0 1 10 0v1.5" />
      <rect x="2" y="9.5" width="3" height="4" rx="1" />
      <rect x="11" y="9.5" width="3" height="4" rx="1" />
    </>
  ),
  users: (
    <>
      <circle cx="8" cy="5.5" r="2.6" />
      <path d="M3 13.5c0-2.6 2.2-4 5-4s5 1.4 5 4" />
    </>
  ),
  audit: (
    <>
      <path d="M4 2h5l3 3v9H4z" />
      <path d="M9 2v3h3M6 8.5h4M6 11h4" />
    </>
  ),
  server: (
    <>
      <rect x="2.5" y="3" width="11" height="4.2" rx="1" />
      <rect x="2.5" y="8.8" width="11" height="4.2" rx="1" />
      <path d="M5 5.1h.01M5 10.9h.01" />
    </>
  ),
  groups: (
    <>
      <circle cx="6" cy="6" r="2.5" />
      <path d="M10 6H8c-2.2 0-4 1.8-4 4v2" />
      <circle cx="14" cy="6" r="2.5" />
      <path d="M14 6h2c2.2 0 4 1.8 4 4v2" />
    </>
  ),
  refresh: (
    <>
      <path d="M13 8a5 5 0 1 1-1.5-3.6" />
      <path d="M13 2.5V5h-2.5" />
    </>
  ),
  shield: (
    <>
      <path d="M8 2 3 4v4c0 3 2.2 5 5 6 2.8-1 5-3 5-6V4z" />
      <path d="M5.8 8l1.6 1.6 2.8-3" />
    </>
  ),
  lock: (
    <>
      <rect x="3.5" y="7" width="9" height="6" rx="1" />
      <path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2" />
    </>
  ),
  download: (
    <>
      <path d="M8 2.5v7" />
      <path d="M4.5 6.5 8 10l3.5-3.5" />
      <path d="M3 13.5h10" />
    </>
  ),
};

export function Icon({ name, size = 16 }: { name: IconName; size?: number }) {
  return (
    <svg
      className="icon"
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {SHAPES[name]}
    </svg>
  );
}
