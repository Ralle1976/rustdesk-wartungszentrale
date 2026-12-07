import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import './fonts.css';
/* In the order of the cascade: a style sheet may only rely on the ones before it. */
import './styles/tokens.css';
import './styles/shell.css';
import './styles/auth.css';
import './styles/page.css';
import './styles/figures.css';
import './styles/panels.css';
import './styles/controls.css';
import './styles/pills.css';
import './styles/alerts.css';
import './styles/data.css';
import './styles/desk.css';
import './styles/device-user-pages.css';
import './a11y.css';

export const metadata: Metadata = {
  title: 'Wartungszentrale',
  description: 'Enterprise-Fernwartung, Audit-Ledger und Domänen-SSO',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="de">
      <head>
        {/* The two weights every screen shows; without this the browser finds them only after the stylesheet. */}
        <link rel="preload" href="/fonts/ibm-plex-sans-400.woff2" as="font" type="font/woff2" crossOrigin="anonymous" />
        <link rel="preload" href="/fonts/ibm-plex-sans-700.woff2" as="font" type="font/woff2" crossOrigin="anonymous" />
      </head>
      <body>{children}</body>
    </html>
  );
}
