'use client';

import Link from 'next/link';
import { Fragment, useState } from 'react';
import { Icon, type IconName } from './icons';
import styles from './shell.module.css';

type Item = {
  id: string;
  href: string;
  label: string;
  icon: IconName;
  group: 'betrieb' | 'verwaltung';
  title?: string;
};

const GROUPS = [
  { id: 'betrieb', heading: 'Betrieb' },
  { id: 'verwaltung', heading: 'Prüfung & Verwaltung' },
] as const;

// The ways on, in two groups. On a wide screen they are the list of the sidebar. Where the sidebar lies flat they are
// chips in as many lines as they need; up to the width of a phone seven of them do not fit into one line, and a line
// that scrolls sideways hides where the others are. There they stand behind the button "Menü", which names the open
// page, and the list closes again after a way was taken.
export function ShellNav({ items, active }: { items: ReadonlyArray<Item>; active?: string }) {
  const [open, setOpen] = useState(false);
  const current = items.find((item) => item.id === active);

  return (
    <>
      <button
        type="button"
        className={`btn ${styles.menuToggle}`}
        aria-expanded={open}
        aria-controls="studio-nav"
        onClick={() => setOpen((shown) => !shown)}
      >
        Menü
        {current ? <span className={styles.menuCurrent}>{current.label}</span> : null}
      </button>
      <nav id="studio-nav" className="studio-nav" aria-label="Hauptnavigation" data-open={open}>
        {GROUPS.map((group) => (
          <Fragment key={group.id}>
            <span className="studio-nav-section">{group.heading}</span>
            {items
              .filter((item) => item.group === group.id)
              .map((item) => (
                <Link
                  key={item.id}
                  href={item.href}
                  className="studio-nav-link"
                  title={item.title}
                  aria-current={active === item.id ? 'page' : undefined}
                  onClick={() => setOpen(false)}
                >
                  <span className="studio-nav-icon" aria-hidden="true">
                    <Icon name={item.icon} />
                  </span>
                  <span>{item.label}</span>
                </Link>
              ))}
          </Fragment>
        ))}
      </nav>
    </>
  );
}
