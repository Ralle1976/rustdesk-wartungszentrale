import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Shell } from '../../../components/shell';
import { ScrollingTable } from '../../../components/scrolling-table';
import { formatMinute } from '../../../lib/pageTime';
import { AuditEntryList } from '../../audit/audit-entry-list';
import { context } from '../../../features/auth/context';
import { requireSession } from '../../../features/auth/guard';
import { onlineStatus } from '../../../features/devices/status';
import { auditDeviceLink, listSessions, sessionStateWord } from '../../../features/devices/sessions';
import type { Zone } from '../../../lib/zones';
import { readAddressChange, readDeviceDetail, readDeviceHistory } from '../../../features/devices/detail';
import { statusBadge, zoneLabel, managementModeLabel } from '../devices-labels';
import { durationText } from '../../sitzungen/sessions-labels';

export const metadata = { title: 'Gerät – Wartungszentrale' };

export const dynamic = 'force-dynamic';

// The device detail page: it reads, and it writes nothing. The order of the checks is the one of the flowchart —
// session, then form, then device — so that a 404 is never an answer to someone without a session (AT-W6-31), and a
// path that is not a UUID never reaches the database.
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await context();
  const me = await requireSession(ctx);
  const { id } = await params;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) notFound();
  const device = await readDeviceDetail(ctx, id);
  if (!device) notFound();

  // The identity triple of the row: every reader that follows reports takes exactly these three values, never the
  // id alone and never an "or" (AT-W6-15).
  const triple = { rustdeskId: device.rustdeskId, deviceUuid: device.deviceUuid, zone: device.zone };
  const [history, address, sessions] = await Promise.all([
    readDeviceHistory(ctx.pool, device.id, 25).catch(() => null),
    readAddressChange(ctx.pool, triple).catch(() => null),
    listSessions(ctx.pool, {
      rustdeskId: triple.rustdeskId,
      zone: triple.zone as Zone,
      deviceUuid: triple.deviceUuid,
      limit: 10,
    }).catch(() => null),
  ]);

  const badge = statusBadge({
    state: device.state as 'active' | 'pending' | 'disabled',
    onlineStatus: onlineStatus(device.lastSeenAt ? new Date(device.lastSeenAt) : null),
  });
  const sessionsLink =
    `/sitzungen?device=${encodeURIComponent(triple.rustdeskId)}&zone=${encodeURIComponent(triple.zone)}` +
    `&uuid=${encodeURIComponent(triple.deviceUuid)}`;
  const auditLink = auditDeviceLink(triple.rustdeskId, triple.deviceUuid, triple.zone);
  const sessionsEmptyText =
    device.state === 'pending'
      ? 'Nur freigegebene Geräte melden Sitzungen; dieses Gerät ist wartend.'
      : device.state === 'disabled'
        ? 'Nur freigegebene Geräte melden Sitzungen; dieses Gerät ist gesperrt.'
        : 'Noch keine Sitzungen für dieses Gerät.';

  return (
    <Shell me={me} active="geraete">
      <div className="devices-page">
        {/* Breadcrumb: Geräte / Firma / Gruppe / Hostname */}
        <nav aria-label="Weg" className="breadcrumb">
          <Link href="/geraete">Geräte</Link>
          <span aria-hidden="true">/</span>
          <Link href={`/geraete?tenant=${device.tenant?.id ?? ''}`}>
            {device.tenant?.name ?? 'Kein Mandant'}
          </Link>
          {device.group ? (
            <>
              <span aria-hidden="true">/</span>
              <Link href={`/geraete?group=${device.group.id}`}>{device.group.name}</Link>
            </>
          ) : null}
          <span aria-hidden="true">/</span>
          <span aria-current="page">{device.hostname || 'Unbenanntes System'}</span>
        </nav>

        <section className="panel" aria-label="Gerätedaten">
          <div className="panel-header">
            <div>
              <h1>{device.hostname || 'Unbenanntes System'}</h1>
              {device.alias ? <p className="panel-desc">Alias: {device.alias}</p> : null}
              <p className="panel-desc">
                RustDesk-ID <span className="devices-num">{device.rustdeskId}</span> · {zoneLabel(device.zone)}
              </p>
            </div>
            <div className="inline-actions">
              <span className={badge.className}>{badge.label}</span>
              {device.state === 'active' && (
                <a
                  href={`rustdesk://${device.rustdeskId}`}
                  className="btn btn-primary"
                  title={`Mit ${device.hostname || device.rustdeskId} verbinden`}
                >
                  Verbinden (rustdesk://)
                </a>
              )}
              <Link href="/geraete" className="btn btn-sm">Zur Geräteliste</Link>
            </div>
          </div>
          <div className="filter-bar">
            <label>
              Mandant
              <span className="cell-primary">{device.tenant?.name ?? 'Kein Mandant'}</span>
            </label>
            <label>
              Gruppe
              <span className="cell-primary">{device.group?.name ?? 'Keine Gruppe'}</span>
            </label>
            <label>
              Betriebssystem
              <span className="cell-primary">{device.os || '—'}</span>
            </label>
            <label>
              RustDesk-Version
              <span className="cell-primary">{device.clientVersion ? `RustDesk ${device.clientVersion}` : '—'}</span>
            </label>
            <label>
              Angemeldeter Benutzer
              <span className="cell-primary">{device.username || '—'}</span>
            </label>
            <label>
              CPU
              <span className="cell-primary">{device.cpu || '—'}</span>
            </label>
            <label>
              Arbeitsspeicher
              <span className="cell-primary">{device.memory || '—'}</span>
            </label>
          </div>
          {device.notes ? (
            <div className="filter-bar">
              <label>
                Wartungsnotiz
                <span className="cell-primary">{device.notes}</span>
              </label>
            </div>
          ) : null}
          {/* The two identifiers in a bar of their own: a console id of 36 characters keeps its line there, and on a
              phone it wraps inside its column (AT-W6-14/19). */}
          <div className="filter-bar">
            <label>
              Konsole-ID
              <code className="devices-ident">{device.id}</code>
            </label>
            <label>
              Geräte-UUID
              <code className="devices-ident">{device.deviceUuid}</code>
            </label>
          </div>
          <div className="filter-bar">
            <label>
              Management-Modus
              <span className="cell-primary">{managementModeLabel(device.managementMode)}</span>
            </label>
          </div>
        </section>

        <section className="panel" aria-label="Faktenzeile">
          <div className="filter-bar">
            <label>
              Erstkontakt
              <span className="cell-primary devices-num">{formatMinute(device.firstSeenAt)}</span>
            </label>
            <label>
              Letzter Heartbeat
              <span className="cell-primary devices-num">
                {device.lastSeenAt ? formatMinute(device.lastSeenAt) : 'Noch keine Meldung'}
              </span>
            </label>
            {address === null ? (
              <label>
                Adresse geändert
                <span className="hinweis" role="alert">Der Nachweis ist derzeit nicht lesbar.</span>
              </label>
            ) : address.changed ? (
              <label>
                Adresse geändert
                <span className="pill pill-danger">
                  ⚠ Adresse geändert{address.receivedAt ? ` — ${formatMinute(address.receivedAt)}` : ''}
                </span>
              </label>
            ) : null}
          </div>
          <div className="filter-bar">
            <label>
              Konsole-ID
              <code className="devices-ident">{device.id}</code>
            </label>
            <label>
              Geräte-UUID
              <code className="devices-ident">{device.deviceUuid}</code>
            </label>
          </div>
          <div className="inline-actions">
            <Link href={sessionsLink}>Sitzungen</Link>
            <Link href={auditLink}>Audit-Log</Link>
          </div>
        </section>

        <section className="panel" aria-label="Verwaltungsverlauf">
          <div className="panel-header">
            <div>
              <h2>Verwaltungsverlauf</h2>
              <p className="panel-desc">Die letzten 25 Einträge dieses Geräts — dieselben Zeilen wie im Audit-Log.</p>
            </div>
          </div>
          {history === null ? (
            <p className="hinweis" role="alert">Der Nachweis ist derzeit nicht lesbar.</p>
          ) : history.length === 0 ? (
            <p className="cell-sub">Noch keine Protokolleinträge für dieses Gerät.</p>
          ) : (
            <AuditEntryList entries={history} />
          )}
        </section>

        <section className="panel" aria-label="Sitzungen">
          <div className="panel-header">
            <div>
              <h2>Sitzungen</h2>
              <p className="panel-desc">Die letzten 10 Sitzungen dieses Geräts.</p>
            </div>
            <Link href={sessionsLink}>Alle Sitzungen dieses Geräts</Link>
          </div>
          {sessions === null ? (
            <p className="hinweis" role="alert">Der Nachweis ist derzeit nicht lesbar.</p>
          ) : sessions.rows.length === 0 ? (
            <p className="cell-sub">{sessionsEmptyText}</p>
          ) : (
            <ScrollingTable>
              <table>
                <thead>
                  <tr>
                    <th scope="col">Beginn</th>
                    <th scope="col">Ende</th>
                    <th scope="col">Dauer</th>
                    <th scope="col">Zustand</th>
                  </tr>
                </thead>
                <tbody>
                  {sessions.rows.map((session) => (
                    <tr key={session.connId}>
                      <td className="devices-num">{session.startedAt ? formatMinute(session.startedAt) : '—'}</td>
                      <td className="devices-num">{session.endedAt ? formatMinute(session.endedAt) : '—'}</td>
                      <td className="devices-num">{durationText(session.durationSeconds, session.complete)}</td>
                      <td>{sessionStateWord(session.complete)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </ScrollingTable>
          )}
        </section>
      </div>
    </Shell>
  );
}
