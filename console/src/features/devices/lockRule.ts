// The one refusal of the lock on a waiting device, shared by the devices page and the command line: no second copy
// that could drift apart. A waiting device has no tenant; locked, it would have no way back — the release needs a
// tenant, and the unassignment refuses a row without one (unassignRule.ts). The devices page offers no lock for a
// waiting device for the same reason.
export const WAITING_LOCK_SENTENCE =
  'Das Gerät ist wartend. Ein wartendes Gerät lässt sich nicht sperren: Ohne Mandant könnte es nicht wieder ' +
  'freigegeben werden. Erst einen Mandanten zuordnen, dann sperren.';
