import type { Dispatch, SetStateAction } from 'react';
import { actionName, kindName, type AuditFilterValues } from './auditLabels';
import styles from './audit.module.css';

type Props = {
  form: AuditFilterValues;
  setForm: Dispatch<SetStateAction<AuditFilterValues>>;
  // Whether the form is open on a phone; a wider screen shows it always.
  open: boolean;
  setOpen: Dispatch<SetStateAction<boolean>>;
  // The actions the entries on record have, for the list to choose from.
  actions: readonly string[];
  busy: boolean;
  // Reads the first page with the values of the form. The argument says whether the list has to come into view.
  onSubmit: (scroll: boolean) => void;
  onReset: () => void;
};

export function AuditFilterSection({ form, setForm, open, setOpen, actions, busy, onSubmit, onReset }: Props) {
  const setField = (key: keyof AuditFilterValues) => (value: string) =>
    setForm((current) => ({ ...current, [key]: value }));

  return (
    <section className="panel" aria-label="Audit-Filter">
      <div className="panel-header">
        <h2>Filter &amp; Suche</h2>
        <button
          type="button"
          className={`btn-sm ${styles.filterToggle}`}
          aria-expanded={open}
          aria-controls="audit-filter-fields"
          onClick={() => setOpen((shown) => !shown)}
        >
          {open ? 'Filter verbergen' : 'Filter anzeigen'}
        </button>
      </div>

      <form
        id="audit-filter-fields"
        className={styles.filterGrid}
        data-open={open}
        onSubmit={(event) => {
          event.preventDefault();
          // On a phone the form covers the list: it closes, and the list comes into view.
          const scroll = open;
          setOpen(false);
          onSubmit(scroll);
        }}
      >
        <label className={styles.span2}>
          Art
          <select value={form.kind} onChange={(event) => setField('kind')(event.target.value)}>
            <option value="">Alle Arten</option>
            <option value="ADMIN">{kindName('ADMIN')}</option>
            <option value="SESSION">{kindName('SESSION')}</option>
          </select>
        </label>
        <label className={styles.span2}>
          Aktion
          <select value={form.action} onChange={(event) => setField('action')(event.target.value)}>
            <option value="">Alle Aktionen</option>
            {actions.map((act) => (
              <option key={act} value={act}>
                {actionName(act)}
              </option>
            ))}
          </select>
        </label>
        <label className={styles.span2}>
          Ausgeführt von
          <input
            type="text"
            placeholder="Name oder Dienstkonto"
            value={form.actor}
            onChange={(event) => setField('actor')(event.target.value)}
          />
        </label>
        <label className={styles.span2}>
          Gerät
          <input
            type="text"
            placeholder="RustDesk-ID, z. B. 123456789"
            value={form.device}
            onChange={(event) => setField('device')(event.target.value)}
          />
        </label>
        <label className={styles.span2}>
          Geräte-UUID
          <input
            type="search"
            placeholder="Kennung des Clients"
            value={form.uuid}
            onChange={(event) => setField('uuid')(event.target.value)}
          />
        </label>
        <label className={styles.span2}>
          Zone
          <select value={form.zone} onChange={(event) => setField('zone')(event.target.value)}>
            <option value="">Alle Zonen</option>
            <option value="kunden">Kunden-Zone</option>
            <option value="intern">Interne Zone</option>
          </select>
        </label>
        <label className={styles.span2}>
          Sammelzuordnung
          <input
            type="search"
            placeholder="Kennung der Sammel-Freigabe"
            value={form.batch}
            onChange={(event) => setField('batch')(event.target.value)}
          />
        </label>
        <div className={styles.range} role="group" aria-label="Zeitraum">
          <label>
            Von
            <input
              type="date"
              className={form.from === '' ? styles.dateEmpty : undefined}
              value={form.from}
              onChange={(event) => setField('from')(event.target.value)}
            />
          </label>
          <label>
            Bis
            <input
              type="date"
              className={form.to === '' ? styles.dateEmpty : undefined}
              value={form.to}
              onChange={(event) => setField('to')(event.target.value)}
            />
          </label>
        </div>
        <label className={styles.span2}>
          Volltext / Hash
          <input
            type="search"
            placeholder="Text, Name oder Hash-Anfang"
            value={form.q}
            onChange={(event) => setField('q')(event.target.value)}
          />
        </label>
        <div className={styles.filterActions}>
          <button type="submit" className="btn-primary" disabled={busy}>
            Filtern
          </button>
          <button type="button" disabled={busy} onClick={onReset}>
            Zurücksetzen
          </button>
        </div>
      </form>
    </section>
  );
}
