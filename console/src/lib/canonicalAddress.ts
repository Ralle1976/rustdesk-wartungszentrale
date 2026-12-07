import { isIP } from 'node:net';

// One spelling per address, so that one address gives one tag and one budget: IPv6 in its shortest lower-case
// form, and an IPv4 address that arrived through IPv6 (the mapped form ::ffff:a.b.c.d) as the IPv4 address it is.
// What is not an address stays as it is.
export function canonicalAddress(address: string): string {
  // An address with a zone id (fe80::1%eth0) is one for isIP and none for the URL parser, which throws on it.
  if (isIP(address) !== 6 || address.includes('%')) return address;
  // The URL parser of the runtime serialises an IPv6 address canonically; the mapped form comes out in hex
  // (::ffff:cb00:710a is 203.0.113.10).
  const compact = new URL(`http://[${address}]`).hostname.slice(1, -1);
  const mapped = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(compact);
  if (!mapped) return compact;
  const bytes = mapped.slice(1).flatMap((group) => {
    const value = Number.parseInt(group, 16);
    return [value >> 8, value & 255];
  });
  return bytes.join('.');
}
