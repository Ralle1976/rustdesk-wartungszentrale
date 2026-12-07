import { Shell } from '../../components/shell';
import { checkAuditIntegrity, queryAuditLedger } from '../../features/audit/service';
import { context } from '../../features/auth/context';
import { requireSession } from '../../features/auth/guard';
import { mayExportAudit } from '../../features/auth/keyrule';
import { PAGE_SIZE } from './audit-actions';
import { AuditPanel } from './audit-panel';

export const metadata = { title: 'Audit-Log – Wartungszentrale' };

export const dynamic = 'force-dynamic';

export default async function Page() {
  const ctx = await context();
  const me = await requireSession(ctx);
  const [initialQuery, initialIntegrity] = await Promise.all([
    queryAuditLedger(ctx.pool, { limit: PAGE_SIZE }),
    checkAuditIntegrity(ctx),
  ]);

  return (
    <Shell me={me} active="audit">
      <AuditPanel
        initialQuery={initialQuery}
        initialIntegrity={initialIntegrity}
        canExport={mayExportAudit(me.role)}
      />
    </Shell>
  );
}
