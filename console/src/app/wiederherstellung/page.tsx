import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Public } from '../../components/shell';
import { RegisterWithSecret } from '../../components/register';
import { readConsole } from '../../lib/origin';

export const metadata = { title: 'Zugang wiederherstellen – Wartungszentrale' };

export const dynamic = 'force-dynamic';

// Only the owner comes back this way, and only when explicitly enabled via ALLOW_WEB_RECOVERY=1.
export default function Page() {
  if (!readConsole().allowWebRecovery) notFound();
  return (
    <Public
      title="Zugang wiederherstellen"
      subtitle="Nur für den Eigentümer: Einmaliger Wiederherstellungscode zusammen mit einem neuen Passkey."
    >
      <RegisterWithSecret
        begin="/wiederherstellung/options"
        verify="/wiederherstellung/verify"
        field="code"
        secretLabel="Wiederherstellungscode"
        button="Zugang wiederherstellen"
      />
      <div className="auth-links">
        <Link href="/anmeldung">Zur Anmeldung</Link>
      </div>
    </Public>
  );
}
