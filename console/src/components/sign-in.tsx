'use client';
import { useState } from 'react';
import { messageOf, passkeyFlow } from './passkey';

type SignInProps = {
  ssoEnabled?: boolean;
  ssoProviderName?: string;
  ssoErrorMessage?: string | null;
};

// Passkey sign-in, and the sign-in of the domain when this server has one.
export function SignIn({ ssoEnabled = false, ssoProviderName = 'Domänen-SSO', ssoErrorMessage = null }: SignInProps) {
  const [text, setText] = useState(ssoErrorMessage ?? '');
  const [busy, setBusy] = useState(false);

  const signIn = async (): Promise<void> => {
    setText('');
    setBusy(true);
    try {
      await passkeyFlow('/anmeldung/options', '/anmeldung/verify', 'get');
      // A full load: from here on the pages belong to a signed-in person.
      window.location.assign('/geraete');
    } catch (error) {
      setText(messageOf(error));
      setBusy(false);
    }
  };

  return (
    <div className="flow">
      <button type="button" className="btn-primary btn-block" onClick={signIn} disabled={busy}>
        {busy ? 'Passkey wird geprüft…' : 'Mit Passkey anmelden'}
      </button>

      {/* The page is open to everybody: it names the ways in that this server has, and says nothing about the others. */}
      {ssoEnabled ? (
        <>
          <div className="auth-divider">oder</div>
          <a href="/api/auth/sso/login" className="btn btn-sso">
            Mit Domäne / {ssoProviderName} anmelden
          </a>
        </>
      ) : null}

      {text === '' ? null : (
        <p className="fehler" role="alert">
          {text}
        </p>
      )}
    </div>
  );
}
