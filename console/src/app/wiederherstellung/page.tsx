import Link from 'next/link';
import { Public } from '../../components/shell';
import { RegisterWithSecret } from '../../components/register';

export const metadata = { title: 'Zugang wiederherstellen – Wartungszentrale' };

export const dynamic = 'force-dynamic';

// Only the owner comes back this way. Another person gets a new key through „Passkey zurücksetzen“ on /benutzer.
export default function Page() {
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
