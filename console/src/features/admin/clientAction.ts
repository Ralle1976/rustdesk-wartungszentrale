'use client';
import { messageOf, passkeyFlow } from '../../components/passkey';

// A JSON mutation of the admin routes; if the server asks for a 5-minute WebAuthn re-authentication
// (code === 'confirmation_required'), the Passkey step-up flow runs and the mutation is repeated once.
async function adminAction<T>(
  method: 'POST' | 'PATCH',
  url: string,
  payload: Record<string, unknown>,
): Promise<T> {
  const send = () =>
    fetch(url, {
      method,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    });

  let response = await send();
  let body = (await response.json().catch(() => ({}))) as { error?: string; code?: string };

  if (response.status === 403 && body.code === 'confirmation_required') {
    try {
      await passkeyFlow('/api/auth/confirm/options', '/api/auth/confirm/verify', 'get');
    } catch (error) {
      // Nothing was sent yet: the failure travels as a refusal, so a batch run keeps its selection.
      const failure = new Error(`Erneute Passkey-Bestätigung fehlgeschlagen: ${messageOf(error)}`);
      (failure as Error & { status?: number }).status = 403;
      throw failure;
    }
    response = await send();
    body = (await response.json().catch(() => ({}))) as { error?: string; code?: string };
  }

  if (!response.ok) {
    // The status travels with the message: the Sammel-Freigabe reads it to tell a refusal (the selection
    // stays) from an unknown result (the list is read again).
    const error = new Error(body.error || `Aktion fehlgeschlagen (HTTP ${response.status}).`);
    (error as Error & { status?: number }).status = response.status;
    throw error;
  }
  return body as T;
}

// Posts an admin JSON mutation.
export const postAdminAction = <T = Record<string, unknown>>(
  url: string,
  payload: Record<string, unknown>,
): Promise<T> => adminAction<T>('POST', url, payload);

// The same for a route that takes the change as a PATCH (the metadata of a device).
export const patchAdminAction = <T = Record<string, unknown>>(
  url: string,
  payload: Record<string, unknown>,
): Promise<T> => adminAction<T>('PATCH', url, payload);
