import { createHmac } from 'node:crypto';

// A tag stands for a client address wherever the address would otherwise be written down: in the chain, which
// cannot be deleted, and on the device row. 16 hex characters of an HMAC: the same address gives the same tag,
// and without the key nobody computes the address from it.
export function addressTag(key: string, address: string): string {
  return createHmac('sha256', key).update(address).digest('hex').slice(0, 16);
}

// Read where the dependencies of the process are made, never while a module loads. Messages name the variable, never
// its value. The partial type, like in readZoneHosts: tests pass a few variables.
export function readAddressTagKey(source: Partial<NodeJS.ProcessEnv> = process.env): string {
  const key = source.ADDRESS_TAG_KEY;
  if (!key) throw new Error('Missing environment variable ADDRESS_TAG_KEY');
  // Who holds tags and candidate addresses could try out a short key.
  if (key.length < 32) throw new Error('ADDRESS_TAG_KEY must have at least 32 characters');
  // A long key of one character is as easy to try out as one character.
  if (new Set(key).size < 8) throw new Error('ADDRESS_TAG_KEY must have at least 8 different characters');
  return key;
}
