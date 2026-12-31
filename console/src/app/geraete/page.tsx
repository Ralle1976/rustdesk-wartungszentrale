import { Shell } from '../../components/shell';
import { listAdminDevices } from '../../features/admin/devices';
import { listDeviceGroups } from '../../features/admin/groups';
import { context } from '../../features/auth/context';
import { requireSession } from '../../features/auth/guard';
import { isReadOnlyRole, mayChange, mayExportAudit } from '../../features/auth/keyrule';
import { DevicesPanel } from './devices-panel';

export const metadata = { title: 'Geräte – Wartungszentrale' };

export const dynamic = 'force-dynamic';

type Search = { tenant?: string | string[]; group?: string | string[] };

// One value of the address, however it was written.
const one = (value: string | string[] | undefined): string =>
  (Array.isArray(value) ? value[0] ?? '' : value ?? '').trim();

export default async function Page({ searchParams }: { searchParams: Promise<Search> }) {
  const ctx = await context();
  const me = await requireSession(ctx);
  // The groups come with the page: the folder tree and the group select of a row stand filled from the first paint.
  const [initialData, groups, params] = await Promise.all([
    listAdminDevices(ctx),
    listDeviceGroups(ctx),
    searchParams,
  ]);

  return (
    <Shell me={me} active="geraete">
      <DevicesPanel
        initialData={initialData}
        initialGroups={groups.map((group) => ({
          id: group.id,
          name: group.name,
          parentId: group.parentId,
          tenantId: group.tenantId,
        }))}
        initialTenant={one(params.tenant)}
        initialGroup={one(params.group)}
        canManage={mayChange(me.role)}
        mayUseDesk={!isReadOnlyRole(me.role)}
        canExport={mayExportAudit(me.role)}
        actorName={me.name}
      />
    </Shell>
  );
}
