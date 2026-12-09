import Link from 'next/link';
import type { ReactNode } from 'react';
import { isReadOnlyRole, roleLabel } from '../features/auth/keyrule';
import type { SignedIn } from '../features/auth/sessions';
import { readConsole } from '../lib/origin';
import { Icon, type IconName } from './icons';
import { ShellNav } from './shell-nav';
import { SignOut } from './sign-out';
import styles from './shell.module.css';

export type NavSection = 'uebersicht' | 'geraete' | 'sitzungen' | 'benutzer' | 'audit' | 'server' | 'steuerpult';

// Stands on every page while the server runs without the rule of the hardware key. Nobody is to overlook that.
export function HardwareNotice() {
  if (readConsole().requireHardwareKey) return null;
  return (
    <p className="hinweis" role="alert">
      Achtung: Auf diesem Server ist der Hardware-Schlüssel für Eigentümer und Admins nicht erzwungen (
      <code className="mono">REQUIRE_HARDWARE_KEY</code> ist aus).
    </p>
  );
}

// The name of the product and the line that says what it is. The public pages, the shell and the page of an
// unknown path show the same two.
export function Brand() {
  return (
    <>
      <span className="studio-brand-mark" aria-hidden="true">WZ</span>
      <span>
        Wartungszentrale
        <span className="studio-brand-sub">Fernwartung und Geräteverwaltung</span>
      </span>
    </>
  );
}

// The frame of the three public pages: sign-in, setup, recovery.
export function Public({ title, subtitle, children }: { title: string; subtitle?: string; children: ReactNode }) {
  return (
    <div className="auth-root">
      <main className={`auth-card schmal ${styles.card}`}>
        <div className="auth-card-header">
          <div className="studio-brand">
            <Brand />
          </div>
          <h1>{title}</h1>
          {subtitle ? <p className="auth-subtitle">{subtitle}</p> : null}
        </div>
        <HardwareNotice />
        {children}
      </main>
    </div>
  );
}

// `title` says in one sentence what a short name leaves open; it shows over the link in the navigation.
const NAV_ITEMS: ReadonlyArray<{
  id: NavSection;
  href: string;
  label: string;
  icon: IconName;
  group: 'betrieb' | 'verwaltung';
  title?: string;
}> = [
  { id: 'uebersicht', href: '/geraete#uebersicht', label: 'Übersicht', icon: 'overview', group: 'betrieb' },
  { id: 'geraete', href: '/geraete', label: 'Geräte', icon: 'devices', group: 'betrieb' },
  {
    id: 'sitzungen',
    href: '/sitzungen',
    label: 'Sitzungen',
    icon: 'sessions',
    group: 'betrieb',
    title: 'Die Fernwartungs-Sitzungen aus der Protokollkette: welches Gerät war verbunden, wie lange und wann.',
  },
  {
    id: 'steuerpult',
    href: '/steuerpult',
    label: 'VR-Steuerpult',
    icon: 'headset',
    group: 'betrieb',
    title:
      'VR heißt Virtual Reality: Fernwartung von einem Bedienfeld aus, im Browser. Der 3D-Raum braucht ein Fenster ab 1200 Pixel Breite; darunter zeigt die Seite das Bedienfeld allein.',
  },
  { id: 'benutzer', href: '/benutzer', label: 'Benutzer & Rollen', icon: 'users', group: 'verwaltung' },
  { id: 'audit', href: '/audit', label: 'Audit-Log', icon: 'audit', group: 'verwaltung' },
  { id: 'server', href: '/server', label: 'Server & Pakete', icon: 'server', group: 'verwaltung' },
];

function roleBadgeClass(role: string): string {
  if (role === 'owner') return 'pill pill-info';
  if (role === 'admin') return 'pill pill-ok';
  if (role === 'technician') return 'pill pill-neutral';
  return 'pill pill-warn';
}

// The frame of every page behind the sign-in.
export function Shell({
  me,
  active,
  children,
}: {
  me: SignedIn;
  active?: NavSection;
  children: ReactNode;
}) {
  const roleText = roleLabel(me.role);
  const readOnly = isReadOnlyRole(me.role);

  return (
    <div className="studio-root">
      <header className={`studio-header ${styles.header}`}>
        <Link href="/geraete" className="studio-brand">
          <Brand />
        </Link>
        <div className="studio-userbar">
          {/* The chip carries the role; the line names the person and nothing more. */}
          <p className={`studio-user-text ${styles.userText}`}>Angemeldet als {me.name}</p>
          <span className={roleBadgeClass(me.role)}>
            {readOnly ? (
              <>
                <Icon name="lock" size={12} /> {roleText} · Nur Lesen
              </>
            ) : (
              roleText
            )}
          </span>
          <SignOut />
        </div>
      </header>

      {!readConsole().requireHardwareKey ? (
        <div className="banner-stack">
          <HardwareNotice />
        </div>
      ) : null}

      <div className="studio-body">
        <aside className={`studio-sidebar ${styles.sidebar}`}>
          <ShellNav items={NAV_ITEMS} active={active} />
        </aside>

        <main className="studio-main">{children}</main>
      </div>
    </div>
  );
}
