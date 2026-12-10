import { describe, expect, it } from 'vitest';
import { assignEffect } from './assignEffect';

// The four lines of the effectiveness rule (wave 6, §3.1.4), word for word, for the audit list, the export and
// the detail page. The entry carries the ids of the attempt, the row stands at reading time.
describe('assignEffect', () => {
  const entry = { device: { id: 'd1' }, tenant: { id: 't1' } };

  it('saysNotEffectiveWhileTheDeviceStillWaits', () => {
    expect(assignEffect(entry, { state: 'pending', tenant_id: null }, 1)).toBe('nicht wirksam – Gerät wartet noch');
    // Waiting wins even when the tenant already matches: nothing has been assigned yet.
    expect(assignEffect(entry, { state: 'pending', tenant_id: 't1' }, 3)).toBe('nicht wirksam – Gerät wartet noch');
  });

  it('saysNotEffectiveWhenTheDeviceWentToAnotherTenant', () => {
    expect(assignEffect(entry, { state: 'active', tenant_id: 't9' }, 1)).toBe('nicht wirksam – Gerät gehört inzwischen einem anderen Mandanten');
  });

  it('saysEffectiveForTheSingleAttemptThatHolds', () => {
    expect(assignEffect(entry, { state: 'active', tenant_id: 't1' }, 1)).toBe('wirksam');
    expect(assignEffect(entry, { state: 'disabled', tenant_id: 't1' }, 1)).toBe('wirksam'); // later locked, the assignment held
  });

  it('namesTheUnattributableShareAmongRepeatedAttempts', () => {
    expect(assignEffect(entry, { state: 'active', tenant_id: 't1' }, 3)).toBe(
      'einer von 3 Versuchen mit demselben Mandanten; welcher gewirkt hat, ist nicht belegbar',
    );
  });
});
