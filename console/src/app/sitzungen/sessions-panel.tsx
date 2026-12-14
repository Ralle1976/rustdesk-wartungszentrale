'use client';
import Link from 'next/link';
import { useState } from 'react';
import { auditDeviceLink, EMPTY_SESSION_FILTER, type SessionFilterValues, type SessionPage } from '../../features/devices/sessions';
import { Icon } from '../../components/icons';
import { ScrollingTable } from '../../components/scrolling-table';
import { formatPageTime } from '../../lib/pageTime';
import { exportSessions, readSessions } from './sessions-actions';
import { describeSessionFilter, durationText, humanDuration, sessionState, zoneLabel } from './sessions-labels';
import styles from './sitzungen.module.css';

type Props = {
  initial: SessionPage;
  initialFilter: SessionFilterValues;
  canExport: boolean;
};

// The zones of the filter, in the words of the page.
const ZONES = [
  { value: '', label: 'Alle Zonen' },
  { value: 'kunden', label: 'Kunden' },
  { value: 'intern', label: 'Intern' },
];

export function SessionsPanel({ initial, initialFilter, canExport }: Props) {
  const [data, setData] = useState<SessionPage>(initial);
  const [filter, setFilter] = useState<SessionFilterValues>(initialFilter);
  // The filter the list on screen was read with. The line above the list names it, so that a typed but not yet
  // applied filter does not pretend to be the one of the rows. The export takes it as well: a file must carry
  // the filter of the rows it holds, not the one someone typed into the empty field.
  const [applied, setApplied] = useState<SessionFilterValues>(initialFilter);
  const [page, setPage] = useState(initial.page);
  const [busy, setBusy] = useState(false);
  const [exporting, setExporting] = useState<'csv' | 'json' | null>(null);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  const setField = (key: keyof SessionFilterValues) => (value: string) =>
    setFilter((current) => ({ ...current, [key]: value }));

  const load = async (target: number, values: SessionFilterValues): Promise<void> => {
    setBusy(true);
    setError('');
    try {
      const result = await readSessions(values, target);
      setData(result);
      setApplied(values);
      setPage(target);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Abfrage fehlgeschlagen.');
    } finally {
      setBusy(false);
    }
  };

  const reset = (): void => {
    setFilter(EMPTY_SESSION_FILTER);
    void load(1, EMPTY_SESSION_FILTER);
  };

  const handleExport = async (format: 'csv' | 'json'): Promise<void> => {
    setError('');
    setNotice('');
    setExporting(format);
    try {
      const seq = await exportSessions(format, applied);
      setNotice(`Sitzungen als ${format.toUpperCase()}-Datei exportiert und als Eintrag #${seq} protokolliert.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Export fehlgeschlagen.');
    } finally {
      setExporting(null);
    }
  };

  const pageCount = Math.max(1, Math.ceil(data.total / data.limit));
  const appliedRows = describeSessionFilter(applied);
  const filtered = appliedRows.length > 0;

  return (
    <div className={styles.page}>
      <div className="page-header" id="uebersicht">
        <h1>Sitzungen</h1>
        {canExport ? (
          <div className="page-actions">
            <button
              type="button"
              className="btn-primary"
              onClick={() => void handleExport('csv')}
              disabled={exporting !== null}
            >
              <Icon name="download" /> {exporting === 'csv' ? 'Exportiere CSV…' : 'CSV exportieren'}
            </button>
            <button type="button" onClick={() => void handleExport('json')} disabled={exporting !== null}>
              <Icon name="download" /> {exporting === 'json' ? 'Exportiere JSON…' : 'JSON exportieren'}
            </button>
          </div>
        ) : null}
        <p className="page-subtitle">
          Die Fernwartungs-Sitzungen aus der Protokollkette: welches Gerät war verbunden, wie lange, und wann. Der
          Nachweis zu einer Sitzung steht im Audit-Log.
        </p>
        <p className={styles.actionStatus} role="status">
          {notice}
        </p>
      </div>

      <section className="kpi-grid" aria-label="Kennzahlen der Sitzungen">
        <div className="kpi-card" data-tone="accent">
          <span className="kpi-label">Sitzungen gesamt</span>
          <span className="kpi-value">{data.summary.total}</span>
        </div>
        <div className="kpi-card" data-tone={data.summary.open > 0 ? 'warn' : undefined}>
          <span className="kpi-label">noch offen</span>
          <span className="kpi-value">{data.summary.open}</span>
        </div>
        <div className="kpi-card">
          <span className="kpi-label">Gesamtdauer</span>
          <span className="kpi-value">{humanDuration(data.summary.durationSeconds)}</span>
        </div>
        <div className="kpi-card" data-tone={data.summary.incomplete > 0 ? 'danger' : undefined}>
          <span className="kpi-label">ohne Ende</span>
          <span className="kpi-value">{data.summary.incomplete}</span>
          <span className="kpi-meta">Sitzungen ohne gemeldetes Ende</span>
        </div>
      </section>

      <section className="panel sessions-table" aria-label="Sitzungsliste und Filter">
        <div className="panel-header">
          <div>
            <h2>Sitzungen ({data.rows.length} von {data.total})</h2>
            <p className="panel-desc">Die neuesten zuerst. Der Zeitraum zählt die Sitzungen, die in ihm liefen.</p>
          </div>
        </div>

        <form
          className={styles.filterForm}
          onSubmit={(event) => {
            event.preventDefault();
            void load(1, filter);
          }}
        >
          <div className="filter-bar">
            <label>
              RustDesk-ID
              <input
                type="search"
                placeholder="z. B. 123456789"
                value={filter.device}
                onChange={(e) => setField('device')(e.target.value)}
              />
            </label>
            <label>
              Zone
              <select value={filter.zone} onChange={(e) => setField('zone')(e.target.value)}>
                {ZONES.map((zone) => (
                  <option key={zone.value} value={zone.value}>
                    {zone.label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Geräte-UUID
              <input
                type="search"
                placeholder="Kennung des Clients"
                value={filter.uuid}
                onChange={(e) => setField('uuid')(e.target.value)}
              />
            </label>
            <label>
              Von
              <input type="date" value={filter.from} onChange={(e) => setField('from')(e.target.value)} />
            </label>
            <label>
              Bis
              <input type="date" value={filter.to} onChange={(e) => setField('to')(e.target.value)} />
            </label>
          </div>

          <div className="inline-form">
            <button type="submit" className="btn-primary" disabled={busy}>
              Filtern
            </button>
            <button type="button" disabled={busy} onClick={reset}>
              Zurücksetzen
            </button>
          </div>
        </form>

        <p className="panel-desc">
          {appliedRows.map((row, index) => (
            <span key={row.label}>
              {index > 0 ? ' · ' : ''}
              {row.label}: <code>{row.value}</code>
            </span>
          ))}
          {appliedRows.length > 0 ? ' · ' : ''}
          Zeiten in MEZ/MESZ.
        </p>

        {error ? (
          <p className="fehler" role="alert">
            {error}
          </p>
        ) : null}

        <ScrollingTable className={styles.rows}>
          <table role="table">
            <thead>
              <tr>
                <th scope="col">Sitzung</th>
                <th scope="col">Gerät</th>
                <th scope="col">Mandant</th>
                <th scope="col">Zone</th>
                <th scope="col">Begonnen</th>
                <th scope="col">Beendet</th>
                <th scope="col">Dauer</th>
                <th scope="col">Nachweis</th>
              </tr>
            </thead>
            <tbody role="rowgroup">
              {data.rows.length === 0 ? (
                <tr role="row">
                  <td role="cell" colSpan={8} className="empty-state">
                    {filtered ? 'Keine Sitzungen für diesen Filter.' : 'Noch keine Sitzungen gemeldet.'}
                  </td>
                </tr>
              ) : (
                data.rows.map((session) => {
                  const state = sessionState(session.complete);
                  return (
                    <tr key={`${session.deviceUuid}-${session.connId}-${session.sessionNo}`} role="row">
                      <td role="cell" data-label="Sitzung">
                        <div className={`cell-primary ${styles.num}`}>Nr. {session.sessionNo}</div>
                        <div className="cell-sub">
                          <span className={`pill pill-${state.tone}`}>{state.label}</span>
                        </div>
                      </td>
                      <td role="cell" data-label="Gerät">
                        <div className="cell-primary">{session.hostname || 'Unbenanntes System'}</div>
                        <div className={`cell-sub ${styles.nowrap} ${styles.num}`}>{session.rustdeskId}</div>
                      </td>
                      <td role="cell" data-label="Mandant">
                        <div className={session.tenantName ? 'cell-primary' : 'cell-sub'}>
                          {session.tenantName || 'Kein Mandant'}
                        </div>
                      </td>
                      <td role="cell" data-label="Zone">
                        <div className="cell-sub">{zoneLabel(session.zone)}</div>
                      </td>
                      <td role="cell" data-label="Begonnen">
                        <div className={`cell-primary ${styles.num}`}>
                          {session.startedAt ? formatPageTime(session.startedAt) : '—'}
                        </div>
                      </td>
                      <td role="cell" data-label="Beendet">
                        <div className={`cell-primary ${styles.num}`}>
                          {session.endedAt ? formatPageTime(session.endedAt) : '—'}
                        </div>
                      </td>
                      <td role="cell" data-label="Dauer">
                        <div className={`cell-primary ${styles.num}`}>
                          {durationText(session.durationSeconds, session.complete)}
                        </div>
                      </td>
                      <td role="cell" data-label="Nachweis">
                        <div className="inline-actions">
                          <Link
                            href={auditDeviceLink(session.rustdeskId, session.deviceUuid, session.zone)}
                            className="btn btn-sm"
                            title="Protokolleinträge dieses Geräts im Audit-Log"
                          >
                            <Icon name="audit" /> Protokoll
                          </Link>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </ScrollingTable>

        {pageCount > 1 ? (
          <nav className={styles.pager} aria-label="Seiten der Liste">
            <button type="button" disabled={busy || page <= 1} onClick={() => void load(page - 1, applied)}>
              Zurück
            </button>
            <span>
              Seite {page} von {pageCount}
            </span>
            <button type="button" disabled={busy || page >= pageCount} onClick={() => void load(page + 1, applied)}>
              Weiter
            </button>
          </nav>
        ) : null}
      </section>
    </div>
  );
}
