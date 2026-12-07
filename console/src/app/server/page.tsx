import { Shell } from '../../components/shell';
import { readServerOverview } from '../../features/admin/serverStatus';
import { context } from '../../features/auth/context';
import { requireSession } from '../../features/auth/guard';
import { ServerPanel } from './server-panel';

export const metadata = { title: 'Server & Pakete – Wartungszentrale' };

export const dynamic = 'force-dynamic';

export default async function Page() {
  const ctx = await context();
  const me = await requireSession(ctx);
  const overview = await readServerOverview(ctx);

  return (
    <Shell me={me} active="server">
      <ServerPanel overview={overview} />
    </Shell>
  );
}
