import { clearSsoFlowCookie } from '../auth/sessions';

export type SsoErrorKey =
  | 'disabled'
  | 'flow_expired'
  | 'state_mismatch'
  | 'nonce_replay'
  | 'token_invalid'
  | 'no_group'
  | 'account_disabled'
  | 'provider_error';

export const SSO_ERROR_MESSAGES: Readonly<Record<SsoErrorKey, string>> = {
  disabled: 'Domänen-SSO ist auf diesem Server nicht aktiviert.',
  flow_expired: 'Der SSO-Anmeldeablauf ist abgelaufen. Bitte erneut anmelden.',
  state_mismatch: 'Die SSO-Anmeldung konnte nicht verifiziert werden (ungültiger Status).',
  nonce_replay: 'Dieses SSO-Token wurde bereits verwendet. Bitte erneut anmelden.',
  token_invalid: 'Die Identitätsprüfung des Domänen-Servers ist fehlgeschlagen.',
  no_group: 'Ihr Domänenkonto ist keiner freigegebenen Wartungszentrale-Gruppe zugeordnet.',
  account_disabled: 'Ihr Zugang ist gesperrt oder die SSO-Verknüpfung wurde widerrufen.',
  provider_error: 'Der Domänen-Anmeldedienst hat die Anmeldung abgelehnt oder nicht geantwortet.',
};

// The refusal of a login as the browser sees it: back to the sign-in page with a key the page turns into a sentence.
export function redirectWithError(origin: string, code: SsoErrorKey, clearCookie = true): Response {
  const target = new URL('/anmeldung', origin);
  target.searchParams.set('sso_error', code);
  const headers = new Headers({ location: target.toString() });
  if (clearCookie) headers.append('set-cookie', clearSsoFlowCookie());
  return new Response(null, { status: 302, headers });
}
