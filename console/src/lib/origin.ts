// The console's own address. It is fixed in the environment and never read from a request: a Host header names
// whatever a caller sends, and the passkeys of a person belong to exactly one host name.
export type ConsoleConfig = {
  origin: string;
  rpId: string;
  rpName: string;
  requireHardwareKey: boolean;
  allowWebRecovery: boolean;
};

export const RP_NAME = 'Wartungszentrale';

// Read where a request is handled or the process starts, never while a module loads (next build loads every route).
export function readConsole(source: Partial<NodeJS.ProcessEnv> = process.env): ConsoleConfig {
  const raw = source.CONSOLE_ORIGIN;
  if (!raw) throw new Error('Missing environment variable CONSOLE_ORIGIN');
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error('CONSOLE_ORIGIN must be an origin, for example https://wartung.example.cloud');
  }
  // No path, no query and no user: the Origin header of a request is compared with this text as it is.
  // https in operation. http for localhost alone: the end-to-end tests run there, and Chromium treats localhost as
  // a secure origin, for passkeys and for Secure cookies alike.
  const plain = url.origin === raw && url.username === '' && url.password === '';
  if (!plain) throw new Error('CONSOLE_ORIGIN must be an origin, for example https://wartung.example.cloud');
  const secure = url.protocol === 'https:' || (url.protocol === 'http:' && url.hostname === 'localhost');
  if (!secure) throw new Error('CONSOLE_ORIGIN must be https, or http for localhost only');
  const hardware = source.REQUIRE_HARDWARE_KEY;
  // Off means that owner and admin may sign in without a hardware key on this server, until the owner has one.
  if (hardware !== undefined && hardware !== '0' && hardware !== '1') throw new Error('REQUIRE_HARDWARE_KEY must be 0 or 1');
  const recovery = source.ALLOW_WEB_RECOVERY;
  // Default closed: the owner recovery route is only opened temporarily via SSH/env when a recovery code is needed.
  if (recovery !== undefined && recovery !== '0' && recovery !== '1') throw new Error('ALLOW_WEB_RECOVERY must be 0 or 1');
  return {
    origin: url.origin,
    rpId: url.hostname,
    rpName: RP_NAME,
    requireHardwareKey: hardware !== '0',
    allowWebRecovery: recovery === '1',
  };
}
