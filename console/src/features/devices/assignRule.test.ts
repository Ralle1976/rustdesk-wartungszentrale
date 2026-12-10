import { describe, expect, it } from 'vitest';
import { assignVerdict } from './assignRule';

// The rule the single path and the batch share (wave 6, §3.1.3): only a waiting device of the tenant's zone
// passes; both refusals name their ground.
describe('assignVerdict', () => {
  const device = (state: string, zone: string) => ({ state, zone });
  const tenant = (kind: string) => ({ kind });

  it('takesAWaitingDeviceOfTheTenantZone', () => {
    expect(assignVerdict(device('pending', 'kunden'), tenant('customer'))).toEqual({ ok: true });
    expect(assignVerdict(device('pending', 'intern'), tenant('internal'))).toEqual({ ok: true });
  });

  it('refusesADeviceThatIsNotWaitingWithTheStateItFound', () => {
    expect(assignVerdict(device('active', 'kunden'), tenant('customer'))).toEqual({ ok: false, reason: 'state', state: 'active' });
    expect(assignVerdict(device('disabled', 'intern'), tenant('internal'))).toEqual({ ok: false, reason: 'state', state: 'disabled' });
  });

  it('refusesACrossZoneTenant', () => {
    expect(assignVerdict(device('pending', 'kunden'), tenant('internal'))).toEqual({ ok: false, reason: 'zone', state: 'pending' });
    expect(assignVerdict(device('pending', 'intern'), tenant('customer'))).toEqual({ ok: false, reason: 'zone', state: 'pending' });
  });
});
