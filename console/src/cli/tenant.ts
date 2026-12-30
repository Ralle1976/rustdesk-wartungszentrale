import { addTenant, type AdminDb, type Actor } from '../features/devices/admin';
import type { TenantKind } from '../features/devices/identity';
import type { AnchorSource } from '../features/ledger/ledger';

export async function tenantAdd(
  db: AdminDb,
  command: { tenantName: string; kind: TenantKind; status: string | undefined },
  actor: Actor,
  anchors: AnchorSource,
): Promise<string> {
  const args = { name: command.tenantName, kind: command.kind, contractStatus: command.status };
  // The answer names what was stored, not what was typed: the rule trims the name and cuts the status.
  const { ledgerSeq, tenantId, name, contractStatus } = await addTenant(db, args, actor, anchors);
  return `Kunde ${name} angelegt (${command.kind}, Vertragsstatus ${contractStatus}, Kennung ${tenantId}). Eintrag ${ledgerSeq} in der Protokollkette.`;
}
