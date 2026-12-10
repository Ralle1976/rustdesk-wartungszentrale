import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { REQUESTED_PATH, contentSecurityPolicy, hostName, newNonce, originAllowed, securityHeaders } from './lib/headers';
import { isDevicePath } from './lib/devicePaths';
import { readConsole } from './lib/origin';
import { readZoneHosts } from './lib/zones';

// Runs on every path: the headers belong to every answer, and a path outside the proxy would be a way around the
// check of the origin. Next.js loads this file for the build, so it reads no variable until a request arrives.
export function proxy(request: NextRequest) {
  const refused = (): NextResponse => new NextResponse(null, { status: 403, headers: securityHeaders(newNonce()) });
  // The console renders no images, so the image optimizer is not needed. It stays closed: left open, it would fetch
  // URLs for whoever asks. The route and everything below it, the form with a trailing slash included.
  if (request.nextUrl.pathname.startsWith('/_next/image')) {
    return new NextResponse(null, { status: 404, headers: securityHeaders(newNonce()) });
  }
  // The device interface of stage 2B stays as it was built: its callers are no browsers and send no Origin. Its
  // host names are its own, a session of the console is never sent to them, and its routes take the zone from the
  // Host header.
  // The exemption belongs to the device paths on a zone host name alone. A zone host name
  // that also served the console would be a second name for it without the origin check, and a
  // device path on the console host name still goes through the origin check.
  const zoneHost = readZoneHosts().has(hostName(request.headers.get('host')));
  const devicePath = isDevicePath(request.nextUrl.pathname);
  if (zoneHost && !devicePath) {
    return new NextResponse(null, { status: 404, headers: securityHeaders(newNonce()) });
  }
  const consoleConfig = readConsole();
  const recoveryPath =
    request.nextUrl.pathname === '/wiederherstellung' || request.nextUrl.pathname.startsWith('/wiederherstellung/');
  if (!zoneHost && recoveryPath && !consoleConfig.allowWebRecovery) {
    return new NextResponse(null, { status: 404, headers: securityHeaders(newNonce()) });
  }
  const deviceInterface = zoneHost && devicePath;
  if (!deviceInterface && !originAllowed(request.method, request.headers.get('origin'), consoleConfig.origin)) return refused();
  // A nonce per request. Next.js takes it from the policy of the request and adds it to its own scripts; every page
  // is rendered per request since.
  const nonce = newNonce();
  const headers = new Headers(request.headers);
  headers.set('x-nonce', nonce);
  headers.set(REQUESTED_PATH, request.nextUrl.pathname);
  headers.set('content-security-policy', contentSecurityPolicy(nonce));
  const response = NextResponse.next({ request: { headers } });
  for (const [name, value] of Object.entries(securityHeaders(nonce))) response.headers.set(name, value);
  // The device detail page answers per request and carries the identifiers of one row (AT-W6-31): no client or
  // shared cache may keep it. The list `/geraete` keeps its behaviour — the rule starts at the second segment.
  if (request.nextUrl.pathname.startsWith('/geraete/')) response.headers.set('cache-control', 'no-store');
  return response;
}
