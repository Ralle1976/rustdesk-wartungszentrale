import { context } from '../../features/auth/context';
import { requireSession } from '../../features/auth/guard';
import { isReadOnlyRole } from '../../features/auth/keyrule';
import { JoinedText } from '../../components/joined-text';
import { Shell } from '../../components/shell';
import { VrDesk } from '../../components/vr-desk';
import styles from './steuerpult.module.css';

export const metadata = { title: 'VR-Steuerpult – Wartungszentrale' };

export const dynamic = 'force-dynamic';

// The gateway address always originates on the server so operator keystrokes cannot be redirected by query links.
export default async function Page() {
  const me = await requireSession(await context());
  // The role matrix gives read-only roles "Lesen" here: the page says so and shows them the state of the line,
  // and the browser of a reader never receives the address of the gateway, so nothing can be sent from it.
  const readOnly = isReadOnlyRole(me.role);
  const gatewayUrl = readOnly ? '' : (process.env.RUSTDESK_GATEWAY_URL ?? '');
  return (
    <Shell me={me} active="steuerpult">
      <div className={styles.pageShell}>
        <div className="page-header">
          <h1>VR-Steuerpult</h1>
          <p className="page-subtitle">
            {readOnly ? (
              'Ihre Rolle darf nicht fernsteuern: Diese Seite zeigt nur den Stand der Leitung, gesendet wird nichts.'
            ) : (
              <JoinedText text="Fernwartung von einem Bedienfeld aus: Tastatur, Tastfeld und Monitorwahl gehen an die verbundene Sitzung. Der 3D-Raum braucht ein Fenster ab 1200 Pixel Breite; darunter zeigt diese Seite das Bedienfeld allein." />
            )}
          </p>
        </div>
        <VrDesk monitors={4} gatewayUrl={gatewayUrl} readOnly={readOnly} />
      </div>
    </Shell>
  );
}
