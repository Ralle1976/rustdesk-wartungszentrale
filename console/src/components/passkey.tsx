'use client';
import { startAuthentication, startRegistration } from '@simplewebauthn/browser';

// The answer of a route that refused: its German text, its status, and the code a page acts on.
export class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly code: string | null) {
    super(message);
    this.name = 'ApiError';
  }
}

type Options = Parameters<typeof startRegistration>[0]['optionsJSON'];

// A call to a route of the console: JSON there and back. The browser adds the origin of the console.
export async function post(path: string, body: unknown = {}): Promise<unknown> {
  let response: Response;
  try {
    response = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  } catch {
    // The browser did not reach the console. Its text is English and technical.
    throw new ApiError('Die Verbindung zum Server ist nicht möglich. Bitte später erneut versuchen.', 0, null);
  }
  const answer = (await response.json().catch(() => ({}))) as { error?: unknown; code?: unknown };
  if (!response.ok) {
    throw new ApiError(
      typeof answer.error === 'string' ? answer.error : 'Das hat nicht geklappt. Bitte später erneut versuchen.',
      response.status,
      typeof answer.code === 'string' ? answer.code : null,
    );
  }
  return answer;
}

// One WebAuthn flow: the options, the authenticator, the answer back to the route that verifies it.
export async function passkeyFlow(begin: string, verify: string, mode: 'create' | 'get', input: Record<string, string> = {}): Promise<unknown> {
  const options = (await post(begin, input)) as Options;
  let answer: Awaited<ReturnType<typeof startRegistration>> | Awaited<ReturnType<typeof startAuthentication>>;
  try {
    answer = mode === 'create'
      ? await startRegistration({ optionsJSON: options })
      : await startAuthentication({ optionsJSON: options as Parameters<typeof startAuthentication>[0]['optionsJSON'] });
  } catch {
    // The authenticator did not answer, or the person cancelled. The text of the library is English and technical.
    throw new ApiError('Der Passkey hat nicht geantwortet. Bitte erneut versuchen.', 0, null);
  }
  return post(verify, { id: answer.id, response: answer });
}

// Only the text of an ApiError reaches the reader. The text of any other error is the text of a library or of
// the browser: English, technical, and about something the reader cannot do anything with.
export const messageOf = (error: unknown): string =>
  error instanceof ApiError ? error.message : 'Das hat nicht geklappt. Bitte später erneut versuchen.';
