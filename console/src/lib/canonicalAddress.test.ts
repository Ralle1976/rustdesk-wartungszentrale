import { describe, expect, it } from 'vitest';
import { canonicalAddress } from './canonicalAddress';

describe('canonicalAddress', () => {
  it('canonicalAddress_bringsAnAddressToOneSpelling', () => {
    // Four spellings of one IPv6 address, and an IPv4 address that arrived through IPv6: one tag and one budget each.
    for (const spelling of ['2001:0db8:0000:0000:0000:0000:0000:0001', '2001:db8::1', '2001:0db8::1', '2001:DB8::1']) {
      expect(canonicalAddress(spelling)).toBe('2001:db8::1');
    }
    // The mapped form in both of its spellings is the IPv4 address.
    expect(canonicalAddress('::ffff:203.0.113.10')).toBe('203.0.113.10');
    expect(canonicalAddress('::ffff:cb00:710a')).toBe('203.0.113.10');
    expect(canonicalAddress('203.0.113.10')).toBe('203.0.113.10');
  });

  it('canonicalAddress_leavesAZoneIdAndWhatIsNoAddressAlone', () => {
    // An address with a zone id is one for isIP and none for the URL parser: it stays as it is, and nothing throws.
    expect(canonicalAddress('fe80::1%eth0')).toBe('fe80::1%eth0');
    expect(canonicalAddress('unknown')).toBe('unknown');
  });
});
