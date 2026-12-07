// The paths of the device interface: the routes the RustDesk client calls. They are the only
// paths that answer without the check of the origin, because their caller is no browser and
// sends no Origin. Everything else on a zone host name is the console, and there the check
// of the origin runs.
export const DEVICE_PATHS = [
  '/api/audit/alarm',
  '/api/audit/conn',
  '/api/audit/file',
  '/api/heartbeat',
  '/api/herkunft',
  '/api/sysinfo',
] as const;

export const isDevicePath = (pathname: string): boolean =>
  DEVICE_PATHS.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
