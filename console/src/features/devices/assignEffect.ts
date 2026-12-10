// The one reading of an assignment entry, shared by the audit list, the audit export and the detail page
// (wave 6, §3.1.4): what the attempt did to the device row, said in the same words everywhere. Pure: it reads
// only its arguments — the entry carries the device and tenant ids of the attempt, the row is the device as it
// stands at reading time, and attempts counts the entries of the same pair in the whole chain.
export type AssignEntry = { device: { id: string }; tenant: { id: string } };
export type AssignDeviceRow = { state: string; tenant_id: string | null };

export function assignEffect(entry: AssignEntry, device: AssignDeviceRow, attempts: number): string {
  if (device.state === 'pending') return 'nicht wirksam – Gerät wartet noch';
  if (device.tenant_id !== entry.tenant.id) return 'nicht wirksam – Gerät gehört inzwischen einem anderen Mandanten';
  if (attempts <= 1) return 'wirksam';
  return `einer von ${attempts} Versuchen mit demselben Mandanten; welcher gewirkt hat, ist nicht belegbar`;
}
