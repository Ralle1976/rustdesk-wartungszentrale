'use client';
import Link from 'next/link';
import { useState } from 'react';
import { messageOf, passkeyFlow } from './passkey';

type Props = { begin: string; verify: string; field: 'wort' | 'code'; secretLabel: string; button: string };

// A person registers a key with a secret that is typed in: the word of the setup or of an invitation, or a recovery code.
export function RegisterWithSecret({ begin, verify, field, secretLabel, button }: Props) {
  const [secret, setSecret] = useState('');
  const [codes, setCodes] = useState<string[]>([]);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);

  const register = async (): Promise<void> => {
    setText('');
    setBusy(true);
    try {
      const answer = (await passkeyFlow(begin, verify, 'create', { [field]: secret })) as { codes?: string[] };
      // The owner's setup answers with the ten recovery codes. They are shown here, once.
      if (answer.codes) {
        setCodes(answer.codes);
        setBusy(false);
      } else {
        window.location.assign('/geraete');
      }
    } catch (error) {
      setText(messageOf(error));
      setBusy(false);
    }
  };

  return (
    <div className="flow">
      {codes.length === 0 ? (
        <>
          <label>
            {secretLabel}
            <input
              type="password"
              autoComplete="off"
              maxLength={64}
              value={secret}
              onChange={(event) => setSecret(event.target.value)}
            />
          </label>
          <button type="button" className="btn-primary btn-block" onClick={register} disabled={busy}>
            {busy ? 'Wird eingerichtet…' : button}
          </button>
        </>
      ) : null}
      {text === '' ? null : (
        <p className="fehler" role="alert">
          {text}
        </p>
      )}
      {codes.length === 0 ? null : (
        <div className="codes">
          <h2>Wiederherstellungscodes</h2>
          <p>
            Jeder Code öffnet den Zugang des Eigentümers einmal, zusammen mit einem neuen Passkey. Die Codes werden nur hier gezeigt: notieren und sicher aufbewahren.
          </p>
          <ol>
            {codes.map((code) => (
              <li key={code}>
                <code>{code}</code>
              </li>
            ))}
          </ol>
          <Link href="/geraete" className="btn btn-primary">
            Weiter zu den Geräten
          </Link>
        </div>
      )}
    </div>
  );
}
