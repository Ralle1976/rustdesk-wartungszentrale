import { Shell } from '../../components/shell';
import { checkAuditIntegrity, queryAuditLedger } from '../../features/audit/service';
import { context } from '../../features/auth/context';
import { requireSession } from '../../features/auth/guard';
import { mayExportAudit } from '../../features/auth/keyrule';
import { PAGE_SIZE, auditFilterValues } from './audit-actions';
import { AuditPanel } from './audit-panel';

export const metadata = { title: 'Audit-Log – Wartungszentrale' };

export const dynamic = 'force-dynamic';

type Search = Record<string, string | string[] | undefined>;

export default async function Page({ searchParams }: { searchParams: Promise<Search> }) {
  const ctx = await context();
  const me = await requireSession(ctx);
  // The address may carry a filter: the link from a session brings the device with it.
  const filter = auditFilterValues(await searchParams);
  const [initialQuery, initialIntegrity] = await Promise.all([
    queryAuditLedger(ctx.pool, {
      kind: filter.kind === 'ADMIN' || filter.kind === 'SESSION' ? filter.kind : '',
      action: filter.action || undefined,
      actor: filter.actor || undefined,
      device: filter.device || undefined,
      uuid: filter.uuid || undefined,
      zone: filter.zone || undefined,
      batch: filter.batch || undefined,
      from: filter.from || undefined,
      to: filter.to || undefined,
      q: filter.q || undefined,
      limit: PAGE_SIZE,
    }),
    checkAuditIntegrity(ctx),
  ]);

  return (
    <Shell me={me} active="audit">
      <AuditPanel
        initialQuery={initialQuery}
        initialIntegrity={initialIntegrity}
        canExport={mayExportAudit(me.role)}
        initialFilter={filter}
      />
    </Shell>
  );
}
