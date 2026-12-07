import type { ReactNode } from 'react';
import type { SsoOff, SsoPublicStatus } from '../../features/sso/config';
import { CopyBox } from './copy-box';
import styles from './server.module.css';

type Props = {
  sso: SsoPublicStatus;
  // Why the sign-in is off; null while it works.
  off: SsoOff | null;
  consoleOrigin: string;
  // Places the card among the cards of the server page.
  className?: string;
};

const setting = `${styles.mono} ${styles.nowrap}`;

// The sign-in page says only "off". Here stands which case it is, so that nobody has to read the environment of the
// server by hand. A problem names a setting and what is wrong with it.
function offLine(off: SsoOff): ReactNode {
  switch (off.reason) {
    case 'off':
      return (
        <>
          Ausgeschaltet: <code className={setting}>SSO_ENABLED</code> steht auf aus.
        </>
      );
    case 'not_configured':
      return (
        <>
          Nicht eingerichtet: Weder <code className={setting}>SSO_ISSUER_URL</code> noch{' '}
          <code className={setting}>SSO_CLIENT_ID</code> ist gesetzt.
        </>
      );
    case 'invalid':
      return <>Fehlerhaft eingerichtet: {off.problem}</>;
  }
}

export function SsoArticle({ sso, off, consoleOrigin, className }: Props) {
  return (
    <article className={['panel', className].filter(Boolean).join(' ')}>
      <div className="panel-header">
        <h2>Anmeldung mit Domänenkonto</h2>
        <span className={sso.enabled ? 'pill pill-ok' : 'pill pill-neutral'}>
          {sso.enabled ? 'An' : 'Aus'}
        </span>
      </div>
      {sso.enabled ? (
        <p className="panel-desc">
          Wer ein Domänenkonto hat, meldet sich mit „Mit Domäne / {sso.providerName} anmelden“ an. Die Rolle kommt aus
          den Gruppen des Domänenkontos; ohne passende Gruppe wird die Anmeldung abgelehnt.
        </p>
      ) : (
        <p className="panel-desc">
          Niemand meldet sich mit einem Domänenkonto an; die Anmeldung läuft nur mit dem Passkey. {off ? offLine(off) : null}
        </p>
      )}

      {sso.enabled ? (
        <dl className={styles.rows}>
          <div>
            <dt>Adresse des Anbieters</dt>
            <dd>
              <span className={`${styles.mono} ${styles.nowrap}`}>{sso.issuerHost}</span>
              <p className={styles.setting}>
                <code className={`${styles.mono} ${styles.nowrap}`}>SSO_ISSUER_URL</code>
              </p>
            </dd>
          </div>
          <div>
            <dt>Name auf dem Anmeldeknopf</dt>
            <dd>{sso.providerName}</dd>
          </div>
          <div>
            <dt>Rollen aus Gruppen</dt>
            <dd>
              {sso.groupMappingCount > 0
                ? `${sso.groupMappingCount} ${sso.groupMappingCount === 1 ? 'Gruppe ist' : 'Gruppen sind'} einer Rolle zugeordnet`
                : 'Keine: Jede Anmeldung mit Domänenkonto wird abgelehnt'}
              <p className={styles.setting}>
                <code className={`${styles.mono} ${styles.nowrap}`}>SSO_GROUP_ROLE_MAP</code>
              </p>
            </dd>
          </div>
          <div>
            <dt>Felder mit den Gruppen</dt>
            <dd>
              <span className={styles.mono}>{sso.groupsClaims.join(', ')}</span>
              <p className={styles.setting}>
                <code className={`${styles.mono} ${styles.nowrap}`}>SSO_GROUPS_CLAIM</code>
              </p>
            </dd>
          </div>
          <div>
            <dt>Bestätigung mit dem Passkey</dt>
            <dd>
              {sso.stepUpPasskey
                ? 'An: Kritische Aktionen verlangen eine neue Bestätigung mit dem Passkey.'
                : 'Aus: Die Anmeldung gilt 5 Minuten lang als Bestätigung.'}
              <p className={styles.setting}>
                <code className={`${styles.mono} ${styles.nowrap}`}>SSO_STEP_UP_PASSKEY</code>
              </p>
            </dd>
          </div>
        </dl>
      ) : null}

      <CopyBox
        label="Weiterleitungs-Adresse"
        value={`${consoleOrigin}/api/auth/sso/callback`}
        setting="SSO_REDIRECT_URI"
        note="Nach der Anmeldung schickt der Anbieter die Person an diese Adresse zurück. Ist SSO_REDIRECT_URI gesetzt, gilt dessen Wert statt dieser Adresse."
      />
    </article>
  );
}
