import Link from 'next/link';
import { Public } from '../../components/shell';
import { RegisterWithSecret } from '../../components/register';

export const metadata = { title: 'Passkey anlegen – Wartungszentrale' };

export const dynamic = 'force-dynamic';

// The setup of the first owner and the registration of an invited person: both with a word, typed in here.
export default function Page() {
  return (
    <Public
      title="Passkey anlegen"
      subtitle="Richten Sie Ihren Passkey mit dem einmaligen Einrichtungswort ein (15 Minuten gültig)."
    >
      <RegisterWithSecret
        begin="/einrichtung/options"
        verify="/einrichtung/verify"
        field="wort"
        secretLabel="Einrichtungswort"
        button="Passkey anlegen"
      />
      <div className="auth-links">
        <Link href="/anmeldung">Zur Anmeldung</Link>
      </div>
    </Public>
  );
}
