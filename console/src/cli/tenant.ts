import { addTenant, type AdminDb, type Actor } from '../features/devices/admin';
import type { TenantKind } from '../features/devices/identity';
import type { AnchorSource } from '../features/ledger/ledger';

export async function tenantAdd(
  db: AdminDb,
  command: { tenantName: string; kind: TenantKind; status: string },
  actor: Actor,
  anchors: AnchorSource,
): Promise<string> {
  const args = { name: command.tenantName, kind: command.kind, contractStatus: command.status };
  const { ledgerSeq, tenantId } = await addTenant(db, args, actor, anchors);
  return `Kunde ${command.tenantName} angelegt (${command.kind}, Kennung ${tenantId}). Eintrag ${ledgerSeq} in der Protokollkette.`;
}
