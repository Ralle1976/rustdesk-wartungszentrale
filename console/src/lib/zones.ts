// The zone of a device is the RustDesk instance it belongs to. On the device interface one host name stands for one zone.
export type Zone = 'kunden' | 'intern';
export const ZONES: readonly Zone[] = ['kunden', 'intern'];

// The zone in the words of the sessions page and its export. A name the list does not know stands as it is.
export function zoneLabel(zone: string): string {
  if (zone === 'kunden') return 'Kunden';
  if (zone === 'intern') return 'Intern';
  return zone;
}

// A host name as a request carries it: letters, digits, dots and hyphens, a letter or digit first and last.
const HOST = /^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/;

// The client sends no zone. DEVICE_ZONES names, per host name, which zone the device interface at that name
// stands for, so that a device of the owner's own network is never taken for a customer device.
// The partial type lets tests pass a few variables: the Next.js types otherwise require NODE_ENV (stage 2A, task 5).
export function readZoneHosts(source: Partial<NodeJS.ProcessEnv> = process.env): ReadonlyMap<string, Zone> {
  const raw = source.DEVICE_ZONES;
  if (!raw) throw new Error('Missing environment variable DEVICE_ZONES');
  const zones = new Map<string, Zone>();
  for (const entry of raw.split(',')) {
    const [name, zone, ...rest] = entry.trim().split('=');
    const host = name.trim().toLowerCase();
    // A scheme, a port or a path would be a key that no request carries. The same host twice, in another case as
    // well, would silently overwrite the first zone.
    if (!HOST.test(host) || !zone || rest.length > 0 || !ZONES.includes(zone as Zone) || zones.has(host)) {
      // The value names host names and never a secret.
      throw new Error('DEVICE_ZONES must list host=zone with zone kunden or intern');
    }
    zones.set(host, zone as Zone);
  }
  return zones;
}
