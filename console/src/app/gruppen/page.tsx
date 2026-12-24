import { Shell } from '../../components/shell';
import { context } from '../../features/auth/context';
import { requireSession } from '../../features/auth/guard';
import { mayChange } from '../../features/auth/keyrule';

export const metadata = { title: 'Firmen & Gruppen – Wartungszentrale' };

export const dynamic = 'force-dynamic';

export default async function Page() {
  const ctx = await context();
  const me = await requireSession(ctx);

  return (
    <Shell me={me} active="gruppen">
      <div className="devices-page">
        <div className="page-header" id="gruppen">
          <h1>Firmen &amp; Gruppen</h1>
          <p className="page-subtitle">
            Geräte-Gruppen anlegen, umbenennen, sortieren und löschen. Jede Gruppe gehört zu einem Mandanten und
            darf unter einer anderen Gruppe stehen. Änderungen werden im Audit-Log protokolliert.
          </p>
          {!mayChange(me.role) ? (
            <p className="hinweis">
              Schreibgeschützte Ansicht: Gruppen anlegen, umbenennen und löschen ist Eigentümern und Admins
              vorbehalten.
            </p>
          ) : null}
        </div>
        <section className="panel" aria-label="Gruppen">
          <div className="panel-header">
            <div>
              <h2>Gruppenbaum</h2>
              <p className="panel-desc">Die Gruppen aller Mandanten mit der Anzahl der zugeordneten Geräte.</p>
            </div>
          </div>
          <div className="hinweis" role="status">
            Die Gruppenverwaltung wird über die API unter /api/admin/groups bedient. Die UI für das Anlegen,
            Umbenennen und Löschen von Gruppen folgt mit der nächsten Wartungswelle.
          </div>
        </section>
      </div>
    </Shell>
  );
}
