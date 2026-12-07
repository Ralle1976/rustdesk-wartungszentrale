import Link from 'next/link';
import { Public } from '../../components/shell';
import { SignIn } from '../../components/sign-in';
import { getSsoPublicStatus } from '../../features/sso/config';
import { SSO_ERROR_MESSAGES, type SsoErrorKey } from '../../features/sso/service';

export const metadata = { title: 'Anmeldung – Wartungszentrale' };

// One of the three public pages. Rendered per request: the nonce of the policy differs per request.
export const dynamic = 'force-dynamic';

type Props = {
  searchParams: Promise<{ sso_error?: string }>;
};

export default async function Page({ searchParams }: Props) {
  const sso = getSsoPublicStatus();
  const query = await searchParams;
  const errorKey = query.sso_error as SsoErrorKey | undefined;
  const ssoErrorMessage = errorKey && Object.hasOwn(SSO_ERROR_MESSAGES, errorKey)
    ? SSO_ERROR_MESSAGES[errorKey]
    : null;

  return (
    <Public
      title="Anmeldung"
      // The page is open to everybody: it names the ways in that this server has, and nothing about the others.
      subtitle={sso.enabled ? 'Anmeldung mit Ihrem Passkey oder mit Ihrem Domänenkonto.' : 'Anmeldung mit Ihrem Passkey.'}
    >
      <SignIn
        ssoEnabled={sso.enabled}
        ssoProviderName={sso.providerName}
        ssoErrorMessage={ssoErrorMessage}
      />
      <div className="auth-links">
        <Link href="/einrichtung">Passkey anlegen</Link>
        <Link href="/wiederherstellung">Zugang des Eigentümers wiederherstellen</Link>
      </div>
    </Public>
  );
}
