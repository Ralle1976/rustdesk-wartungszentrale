import { Shell } from '../../components/shell';
import { listAdminDevices } from '../../features/admin/devices';
import { context } from '../../features/auth/context';
import { requireSession } from '../../features/auth/guard';
import { isReadOnlyRole, mayChange, mayExportAudit } from '../../features/auth/keyrule';
import { DevicesPanel } from './devices-panel';

export const metadata = { title: 'Geräte – Wartungszentrale' };

export const dynamic = 'force-dynamic';

export default async function Page() {
  const ctx = await context();
  const me = await requireSession(ctx);
  const initialData = await listAdminDevices(ctx);

  return (
    <Shell me={me} active="geraete">
      <DevicesPanel
        initialData={initialData}
        canManage={mayChange(me.role)}
        mayUseDesk={!isReadOnlyRole(me.role)}
        canExport={mayExportAudit(me.role)}
        actorName={me.name}
      />
    </Shell>
  );
}
