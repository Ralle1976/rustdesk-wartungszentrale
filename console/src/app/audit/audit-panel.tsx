'use client';
import { useRef, useState } from 'react';
import type { AuditIntegrityReport, AuditQueryResult } from '../../features/audit/service';
import { Icon } from '../../components/icons';
import { AuditEntryList } from './audit-entry-list';
import { AuditFilterSection } from './audit-filter-section';
import { PAGE_SIZE, describeVerifyResult, exportAudit, readAuditPage, verifyAudit } from './audit-actions';
import { describeFilter, EMPTY_FILTER, type AuditFilterValues } from './auditLabels';
import { describeAnchor, describeBreak } from './auditIntegrityLabels';
import { DISPLAY_ZONE_LABEL, displayZoneLabel, formatPageTime } from '../../lib/pageTime';
import { CopyBox } from '../server/copy-box';
import styles from './audit.module.css';

type Props = {
  initialQuery: AuditQueryResult;
  initialIntegrity: AuditIntegrityReport;
  canExport: boolean;
  // The filter the address carried, if it came with one: the link from a session brings the device with it.
  initialFilter?: AuditFilterValues;
};

export function AuditPanel({ initialQuery, initialIntegrity, canExport, initialFilter }: Props) {
  const [data, setData] = useState<AuditQueryResult>(initialQuery);
  const [integrity, setIntegrity] = useState<AuditIntegrityReport>(initialIntegrity);
  const [form, setForm] = useState<AuditFilterValues>(initialFilter ?? EMPTY_FILTER);
  // The filter the entries on screen were read with. The list says so, and an empty list says why it is empty.
  const [applied, setApplied] = useState<AuditFilterValues>(initialFilter ?? EMPTY_FILTER);
  const [page, setPage] = useState(0);
  const [filterOpen, setFilterOpen] = useState(false);
  const [busy, setBusy] = useState<'filter' | 'verify' | 'csv' | 'json' | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const listHeading = useRef<HTMLHeadingElement>(null);

  const loadPage = async (targetPage: number, filter: AuditFilterValues, scroll: boolean): Promise<void> => {
    setBusy('filter');
    try {
      setData(await readAuditPage(targetPage, filter));
      setApplied(filter);
      setPage(targetPage);
      setError('');
      if (scroll) listHeading.current?.scrollIntoView({ block: 'start' });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Audit-Abfrage fehlgeschlagen.');
    } finally {
      setBusy(null);
    }
  };

  const handleVerify = async (): Promise<void> => {
    setError('');
    setNotice('');
    setBusy('verify');
    try {
      const report = await verifyAudit();
      setIntegrity(report);
      const result = describeVerifyResult(report);
      const checkedAt = new Date().toISOString();
      // The line says when the check ran: a result without a time cannot be told from the one before.
      setNotice(result ? `Geprüft um ${formatPageTime(checkedAt)} ${displayZoneLabel(checkedAt)}: ${result}` : '');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Integritätsprüfung fehlgeschlagen.');
    } finally {
      setBusy(null);
    }
  };

  const handleExport = async (format: 'csv' | 'json'): Promise<void> => {
    setError('');
    setNotice('');
    setBusy(format);
    try {
      // The file is a proof to hand on: it carries the filter the entries on screen were read with, not what stands
      // unapplied in the form of the filter.
      const seq = await exportAudit(format, applied);
      setNotice(`Audit-Log als ${format.toUpperCase()}-Datei exportiert und als Eintrag #${seq} protokolliert.`);
      await loadPage(page, applied, false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Export fehlgeschlagen.');
    } finally {
      setBusy(null);
    }
  };

  const resetFilter = (): void => {
    setForm(EMPTY_FILTER);
    void loadPage(0, EMPTY_FILTER, false);
  };

  const visible = data.entries.slice(0, PAGE_SIZE);
  const pageCount = Math.max(1, Math.ceil(data.totalMatched / PAGE_SIZE));
  const breakText = describeBreak(integrity.chain);
  const anchorText = describeAnchor(integrity.anchor, data.headSeq);
  const appliedRows = describeFilter(applied);
  const filtered = appliedRows.length > 0;
  // The filters that are set stand once above the list, not in every row. The kind is one of them where it is set;
  // the entries say their own kind in theirs.
  const goTo = (targetPage: number): void => void loadPage(targetPage, applied, true);

  return (
    <>
      <div className={`page-header ${styles.head}`}>
        <h1>Audit-Log</h1>
        <div className="page-actions">
          <button type="button" onClick={() => void handleVerify()} disabled={busy !== null}>
            {busy === 'verify' ? (
              'Prüfe Kette…'
            ) : (
              <>
                <Icon name="shield" /> Integrität prüfen
              </>
            )}
          </button>
          {canExport ? (
            <>
              <button
                type="button"
                className="btn-primary"
                onClick={() => void handleExport('csv')}
                disabled={busy !== null}
              >
                <Icon name="download" /> CSV exportieren
              </button>
              <button
                type="button"
                onClick={() => void handleExport('json')}
                disabled={busy !== null}
              >
                <Icon name="download" /> JSON exportieren
              </button>
            </>
          ) : null}
        </div>
        <p className="page-subtitle">
          Jeder Eintrag wird per SHA-256-Hash geprüft und lässt sich nachträglich nicht ändern.
        </p>
        <p className={styles.actionStatus} role="status">
          {notice}
        </p>
      </div>

      <section className="kpi-grid" aria-label="Zustand der Kette">
        <div className="kpi-card" data-tone={integrity.chain.ok ? 'ok' : 'danger'}>
          <span className="kpi-label">Integrität</span>
          <span className="kpi-value">{integrity.chain.ok ? '✓ Intakt' : '✕ Beschädigt'}</span>
          <span className="kpi-meta">
            {integrity.chain.ok ? `${integrity.chain.checked} Einträge geprüft` : 'siehe Meldung darunter'}
          </span>
        </div>
        <div className="kpi-card" data-tone="accent">
          <span className="kpi-label">Ketten-Kopf</span>
          <span className="kpi-value">#{data.headSeq}</span>
          <span className={`kpi-meta ${styles.mono}`} title={data.headHash}>
            {data.headHash.slice(0, 12)}…
          </span>
        </div>
        <div className="kpi-card" data-tone={anchorText.tone}>
          <span className="kpi-label">Externer Anker</span>
          <span className={`kpi-value ${styles.nowrap}`}>{anchorText.label}</span>
          <span className="kpi-meta">{anchorText.meta}</span>
        </div>
      </section>

      {breakText ? (
        <p className="fehler" role="alert">
          Kettenfehler erkannt – {breakText}
        </p>
      ) : null}
      {/* An anchor that differs from the chain is an alarm; one that is missing, or secures no entry yet, is a
          warning. */}
      {integrity.anchor.status !== 'ok' || anchorText.tone === 'warn' ? (
        <div className={styles.anchorNote}>
          <p
            className={anchorText.tone === 'danger' ? 'fehler' : 'hinweis'}
            role={anchorText.tone === 'danger' ? 'alert' : 'status'}
          >
            {anchorText.label}: {anchorText.note}
          </p>
          {anchorText.command ? <CopyBox label="Befehl für den Server" value={anchorText.command} /> : null}
        </div>
      ) : null}
      {error ? (
        <p className="fehler" role="alert">
          {error}
        </p>
      ) : null}

      <p className={styles.stripNote}>
        Der Ketten-Kopf ist der zuletzt gespeicherte Eintrag. Der externe Anker ist eine Kopie des Ketten-Kopfs, die
        außerhalb der Datenbank aufbewahrt wird: Stimmt sie mit der Kette überein, sind die Einträge bis zu ihrer
        Nummer seit dem Sichern unverändert.
      </p>

      {!canExport ? (
        <p className="hinweis">
          Audit-Exporte (CSV/JSON) sind Eigentümern, Admins und Auditoren vorbehalten.
        </p>
      ) : null}

      <AuditFilterSection
        form={form}
        setForm={setForm}
        open={filterOpen}
        setOpen={setFilterOpen}
        actions={data.distinctActions}
        busy={busy !== null}
        onSubmit={(scroll) => void loadPage(0, form, scroll)}
        onReset={resetFilter}
      />

      <section className="panel" aria-label="Protokolleinträge">
        <div className="panel-header">
          <h2 ref={listHeading}>Einträge ({visible.length} angezeigt, {data.totalMatched} passend)</h2>
        </div>
        <p className="panel-desc">
          {appliedRows.map((row, index) => (
            <span key={row.label}>
              {index > 0 ? ' · ' : ''}
              {row.label}: <code>{row.value}</code>
            </span>
          ))}
          {appliedRows.length > 0 ? ' · ' : ''}
          Zeiten in {DISPLAY_ZONE_LABEL}.
        </p>

        {visible.length === 0 ? (
          <div className={styles.emptyBox}>
            <p className={styles.emptyTitle}>{filtered ? 'Keine Einträge für diesen Filter.' : 'Noch keine Einträge.'}</p>
            {/* The line under the heading of the list names the filter that matched nothing: a second list of it
                here said it twice. */}
            {filtered ? (
              <button type="button" disabled={busy !== null} onClick={resetFilter}>
                Alle Einträge anzeigen
              </button>
            ) : (
              <p className={styles.emptyText}>Jede Änderung und jede Fernwartung wird hier protokolliert.</p>
            )}
          </div>
        ) : (
          <AuditEntryList entries={visible} />
        )}

        {pageCount > 1 ? (
          <nav className={styles.pager} aria-label="Seiten der Liste">
            <button type="button" disabled={busy !== null || page === 0} onClick={() => goTo(page - 1)}>
              Zurück
            </button>
            <span>
              Seite {page + 1} von {pageCount}
            </span>
            <button type="button" disabled={busy !== null || page >= pageCount - 1} onClick={() => goTo(page + 1)}>
              Weiter
            </button>
          </nav>
        ) : null}
      </section>
    </>
  );
}
