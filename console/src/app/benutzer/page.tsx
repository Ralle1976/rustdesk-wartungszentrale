import { Shell } from '../../components/shell';
import { listAdminUsers } from '../../features/admin/users';
import { context } from '../../features/auth/context';
import { requireSession } from '../../features/auth/guard';
import { mayChange } from '../../features/auth/keyrule';
import { UsersPanel } from './users-panel';

export const metadata = { title: 'Benutzer & Rollen – Wartungszentrale' };

export const dynamic = 'force-dynamic';

export default async function Page() {
  const ctx = await context();
  const me = await requireSession(ctx);
  const initialData = await listAdminUsers(ctx);

  return (
    <Shell me={me} active="benutzer">
      <UsersPanel
        initialData={initialData}
        currentUserId={me.personId}
        canManage={mayChange(me.role)}
      />
    </Shell>
  );
}
