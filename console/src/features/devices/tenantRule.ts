// The one rule for a new tenant, shared by the devices page and the command line: no second copy that could
// drift apart. Pure, so that the page bundle can load this file (lockRule.ts and unassignRule.ts do the same).
// The command line used to store what it was given — spaces around the name, a control character in it, a
// contract status of any length — rows the page cannot produce. The name goes into the chain, the device export
// and the audit list, so both ways have to write the same row. Callers refuse before they append.

// The refusal of the name, in the words of the page: 1 to 200 characters, counted in code points, no control
// character.
export const TENANT_NAME_SENTENCE =
  'Der Mandantenname muss 1 bis 200 Zeichen enthalten und darf keine Steuerzeichen führen.';

export type TenantNameVerdict = { ok: true; name: string } | { ok: false };

export function tenantNameVerdict(raw: string): TenantNameVerdict {
  const name = raw.trim();
  if (name === '' || Array.from(name).length > 200 || /\p{Cc}/u.test(name)) return { ok: false };
  return { ok: true, name };
}

// The contract status: what was given without the spaces around it, `active` when nothing is left of it, and
// never longer than 64 characters — the column of the page knows no other value.
export function tenantContractStatus(raw: string | undefined): string {
  return (raw?.trim() || 'active').slice(0, 64);
}
