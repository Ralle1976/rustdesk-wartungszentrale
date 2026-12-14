import { describe, expect, it } from 'vitest';
import { lockSentence, lockVerdict } from './lockRule';

// The rule of the lock in its pure parts: what it allows, what it refuses and in which words — shared by the
// devices page and the command line, so these sentences are asserted once, here. The database parts of the same
// steps stand in admin/deviceLock.db.test.ts.
describe('lockVerdict', () => {
  it('readsTheTenantOfTheRowAndNotItsState', () => {
    expect(lockVerdict({ state: 'active', tenant_id: 't-1' })).toEqual({ ok: true });
    // A waiting device mostly has no tenant; one that names a tenant has the way back from a lock.
    expect(lockVerdict({ state: 'pending', tenant_id: 't-1' })).toEqual({ ok: true });
    expect(lockVerdict({ state: 'pending', tenant_id: null })).toEqual({ ok: false, state: 'pending' });
    // A row that names a state the console writes only with a tenant, without one.
    expect(lockVerdict({ state: 'active', tenant_id: null })).toEqual({ ok: false, state: 'active' });
  });

  it('refusesInTheWordsOfTheStateAndNamesTheWayForwardOfAWaitingDevice', () => {
    expect(lockSentence('pending')).toBe(
      'Das Gerät ist wartend. Ein wartendes Gerät lässt sich nicht sperren: Ohne Mandant könnte es nicht wieder freigegeben werden. ' +
        'Erst einen Mandanten zuordnen, dann sperren.',
    );
    expect(lockSentence('active')).toBe(
      'Das Gerät gehört keinem Mandanten (Zustand „active“) und lässt sich deshalb nicht sperren: Ohne Mandant könnte es nicht wieder freigegeben werden.',
    );
  });
});
