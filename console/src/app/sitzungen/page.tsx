import { Shell } from '../../components/shell';
import { context } from '../../features/auth/context';
import { requireSession } from '../../features/auth/guard';
import { mayExportAudit } from '../../features/auth/keyrule';
import { listSessions, parseSessionFilter, sessionFilterValues } from '../../features/devices/sessions';
import { SessionsPanel } from './sessions-panel';

export const metadata = { title: 'Sitzungen – Wartungszentrale' };

export const dynamic = 'force-dynamic';

type Search = Record<string, string | string[] | undefined>;

export default async function Page({ searchParams }: { searchParams: Promise<Search> }) {
  const ctx = await context();
  const me = await requireSession(ctx);
  // The address may carry a filter: a link from a device brings its ID with it.
  const values = sessionFilterValues(await searchParams);
  const initial = await listSessions(ctx.pool, parseSessionFilter(values, 1));

  return (
    <Shell me={me} active="sitzungen">
      <SessionsPanel initial={initial} initialFilter={values} canExport={mayExportAudit(me.role)} />
    </Shell>
  );
}
