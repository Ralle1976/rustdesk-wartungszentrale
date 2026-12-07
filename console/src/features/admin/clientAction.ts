'use client';
import { messageOf, passkeyFlow } from '../../components/passkey';

// Posts an admin JSON mutation; if the server requests 5-minute WebAuthn re-authentication
// (code === 'confirmation_required'), prompts the Passkey step-up flow and retries once automatically.
export async function postAdminAction<T = Record<string, unknown>>(
  url: string,
  payload: Record<string, unknown>,
): Promise<T> {
  const send = () =>
    fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    });

  let response = await send();
  let body = (await response.json().catch(() => ({}))) as { error?: string; code?: string };

  if (response.status === 403 && body.code === 'confirmation_required') {
    try {
      await passkeyFlow('/api/auth/confirm/options', '/api/auth/confirm/verify', 'get');
    } catch (error) {
      throw new Error(`Erneute Passkey-Bestätigung fehlgeschlagen: ${messageOf(error)}`);
    }
    response = await send();
    body = (await response.json().catch(() => ({}))) as { error?: string; code?: string };
  }

  if (!response.ok) {
    throw new Error(body.error || `Aktion fehlgeschlagen (HTTP ${response.status}).`);
  }
  return body as T;
}
