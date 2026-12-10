// The one rule of an assignment, shared by the single path and the batch (wave 6, §3.1.3 step 4): no second
// copy that could drift apart. Pure: it reads only what its arguments carry.
export type AssignVerdict =
  | { ok: true }
  | { ok: false; reason: 'state'; state: string }
  | { ok: false; reason: 'zone'; state: string };

export function assignVerdict(device: { state: string; zone: string }, tenant: { kind: string }): AssignVerdict {
  if (device.state !== 'pending') return { ok: false, reason: 'state', state: device.state };
  if ((tenant.kind === 'internal') !== (device.zone === 'intern')) return { ok: false, reason: 'zone', state: device.state };
  return { ok: true };
}

// The cap of the Sammel-Freigabe (§3.1.6). It lives with the pure rule so that the page and the route read the
// same number from one place: the page bundle cannot carry the server module that owns it otherwise.
export const BATCH_MAX = 100;
