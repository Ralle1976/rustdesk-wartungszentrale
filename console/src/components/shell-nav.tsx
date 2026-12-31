'use client';

import Link from 'next/link';
import { Fragment, useEffect, useState } from 'react';
import { Icon, type IconName } from './icons';
import styles from './shell.module.css';

type Item = {
  id: string;
  href: string;
  label: string;
  icon: IconName;
  group: 'primär' | 'betrieb';
  title?: string;
  badge?: 'online';
};

const GROUPS = [
  { id: 'primär', heading: null as string | null },
  { id: 'betrieb', heading: 'Betrieb & Compliance' },
] as const;

// Zeigt den Online-Zähler neben „Geräte“ an. Holt die Zahl selbst, damit die Navigation
// nicht von den Daten der aktuellen Seite abhängt.
function OnlineBadge() {
  const [count, setCount] = useState<number | null>(null);

  useEffect(() => {
    let aborted = false;
    fetch('/api/admin/devices', { cache: 'no-store' })
      .then((res) => {
        if (!res.ok) return null;
        return res.json() as Promise<{ summary?: { online: number } } | null>;
      })
      .then((data) => {
        if (!aborted && data?.summary !== undefined) setCount(data.summary.online);
      })
      .catch(() => undefined);
    return () => {
      aborted = true;
    };
  }, []);

  if (count === null) return null;
  return (
    // The counter is for the eye: hidden from the screen readers, it must not become a part of the name of the link,
    // whose name is the name of the page.
    <span className={styles.onlineBadge} aria-hidden="true" title={`${count} Gerät${count === 1 ? '' : 'e'} online`}>
      {count}
    </span>
  );
}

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
        {GROUPS.map((group) => {
          const groupItems = items.filter((item) => item.group === group.id);
          if (groupItems.length === 0) return null;
          return (
            <Fragment key={group.id}>
              {group.heading ? <span className="studio-nav-section">{group.heading}</span> : null}
              {groupItems.map((item) => (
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
                  {item.badge === 'online' ? <OnlineBadge /> : null}
                </Link>
              ))}
            </Fragment>
          );
        })}
      </nav>
    </>
  );
}
