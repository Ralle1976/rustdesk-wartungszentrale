// The one rule of the lock on a device, shared by the devices page and the command line: no second copy that
// could drift apart. Pure, so that the page bundle can load this file for the visibility of the button
// (unassignRule.ts does the same).
//
// Locked without a tenant, a device would have no way back: the release needs a tenant, the unassignment refuses
// a row without one (unassignRule.ts) and the assignment takes only a waiting device. Mostly that is a waiting
// device, because an assignment sets the tenant and the active state together — but the rule reads the tenant,
// because the tenant is what the way back needs; the schema ties the two to nothing.
export type LockVerdict = { ok: true } | { ok: false; state: string };

export function lockVerdict(device: { state: string; tenant_id: string | null }): LockVerdict {
  return device.tenant_id === null ? { ok: false, state: device.state } : { ok: true };
}

// The refusal in the words of the state. Only a waiting device gets a way forward with it: assigning, the step
// that gives a tenant, takes no other state.
export function lockSentence(state: string): string {
  if (state === 'pending') {
    return 'Das Gerät ist wartend. Ein wartendes Gerät lässt sich nicht sperren: Ohne Mandant könnte es nicht wieder ' +
      'freigegeben werden. Erst einen Mandanten zuordnen, dann sperren.';
  }
  return `Das Gerät gehört keinem Mandanten (Zustand „${state}“) und lässt sich deshalb nicht sperren: Ohne Mandant könnte es nicht wieder freigegeben werden.`;
}
