import { randomBytes } from 'node:crypto';

// The headers of every answer, pages, routes and the answers of the proxy alike. Kept apart from the proxy so that
// they can be read and tested without a request.
export function contentSecurityPolicy(nonce: string, gatewayUrl: string = process.env.RUSTDESK_GATEWAY_URL ?? ''): string {
  return [
    "default-src 'none'",
    // strict-dynamic: a script with the nonce may load further scripts, and nothing else runs.
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'`,
    `style-src 'self' 'nonce-${nonce}'`,
    "img-src 'self' data:",
    "font-src 'self'",
    // The line to the far machine is the one thing that leaves the console, so the policy names where it may go.
    `connect-src 'self'${gatewaySource(gatewayUrl)}`,
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ');
}

// The origin of the gateway in the language of the policy. Without a gateway there is nothing to add, and an
// address that is no address adds nothing either.
function gatewaySource(gatewayUrl: string): string {
  if (gatewayUrl === '') return '';
  try {
    return ` ${new URL(gatewayUrl).origin}`;
  } catch {
    return '';
  }
}

export const STRICT_HEADERS: Readonly<Record<string, string>> = {
  // Two years of HTTPS. No includeSubDomains and no preload: the host is a subdomain of a domain that is not ours.
  'strict-transport-security': 'max-age=63072000',
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'x-frame-options': 'DENY',
  // WebAuthn alone: creating and getting a passkey, for the console's own origin. The rest of what a browser may
  // ask for is closed as far as a policy can name it.
  'permissions-policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), display-capture=(), clipboard-read=(), publickey-credentials-create=(self), publickey-credentials-get=(self)',
};

export function securityHeaders(nonce: string): Record<string, string> {
  return { ...STRICT_HEADERS, 'content-security-policy': contentSecurityPolicy(nonce) };
}

// A nonce per request: base64 of 16 random bytes, 128 bits. Every page view gets its own, so one cannot be reused.
export const newNonce = (): string => randomBytes(16).toString('base64');

// The path a request asked for, handed on to the pages: the page of an unknown path gets no parameter and would
// not know which address failed. The proxy sets it on every request it lets through, over what a client sent.
export const REQUESTED_PATH = 'x-requested-path';

const READ_ONLY = new Set(['GET', 'HEAD', 'OPTIONS']);

// A request that changes something must name the origin of the console. A page of another site can make a browser
// post here, and the browser then sends the origin of that site. No Origin at all is no page of the console: browsers
// send it on every POST, a form post included. GET, HEAD and OPTIONS change nothing and pass.
export function originAllowed(method: string, origin: string | null, expected: string): boolean {
  return READ_ONLY.has(method.toUpperCase()) || origin === expected;
}

// The host name of a Host header: lower case and without a port, read the way zoneFor() reads it for a zone.
export function hostName(host: string | null): string {
  return host?.split(',')[0].trim().toLowerCase().replace(/:\d+$/, '') ?? '';
}
