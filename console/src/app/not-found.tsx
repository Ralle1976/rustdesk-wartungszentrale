import Link from 'next/link';
import { headers } from 'next/headers';
import { Brand } from '../components/shell';
import styles from '../components/shell.module.css';
import { context } from '../features/auth/context';
import { COOKIE, cookieValue, signedIn } from '../features/auth/sessions';
import { REQUESTED_PATH } from '../lib/headers';

// Rendered per request so the CSP nonce from proxy.ts matches the page scripts.
export const dynamic = 'force-dynamic';

// The longest address that is shown in whole; a longer one ends in an ellipsis.
const ADDRESS_MAX = 120;

// The page of a path that the console does not know. It speaks German and carries only
// classes of the stylesheet: the policy of the console allows no inline style.
export default async function NichtGefunden() {
  const request = await headers();
  // The server decides who is signed in. The way back is the overview for a session, the sign-in for a visitor:
  // the overview would only send the visitor there.
  const token = cookieValue(request.get('cookie'), COOKIE);
  const me = await signedIn(await context(), token);
  // The proxy sets this header on every request it lets through, so it is the path that was asked for and not a
  // value a client chose. It is shown as it was asked for, not decoded; React escapes it.
  const asked = request.get(REQUESTED_PATH) ?? '';
  const address = asked.length > ADDRESS_MAX ? `${asked.slice(0, ADDRESS_MAX)}…` : asked;

  return (
    <div className="auth-root">
      <main className={`auth-card schmal ${styles.card}`}>
        <div className="auth-card-header">
          <div className="studio-brand">
            <Brand />
          </div>
          <h1>Seite nicht gefunden</h1>
          {address ? (
            <>
              <p className="auth-subtitle">Diese Adresse gibt es nicht (404):</p>
              <code className={`mono ${styles.address}`}>{address}</code>
            </>
          ) : (
            <p className="auth-subtitle">Diese Adresse gibt es nicht (404).</p>
          )}
          <p className="auth-subtitle">Vielleicht wurde sie inzwischen geändert oder verschoben.</p>
        </div>
        <div className="inline-actions">
          {me ? (
            <Link href="/geraete#uebersicht" className="btn btn-primary">
              Zur Übersicht
            </Link>
          ) : (
            <Link href="/anmeldung" className="btn btn-primary">
              Zur Anmeldung
            </Link>
          )}
        </div>
      </main>
    </div>
  );
}
