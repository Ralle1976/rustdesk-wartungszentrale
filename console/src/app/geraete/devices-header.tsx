'use client';
import Link from 'next/link';
import type { DevicesDashboardData } from '../../features/admin/devices';
import { Icon } from '../../components/icons';
import { messageLine, type Message } from '../../components/message-line';

type Props = {
  data: DevicesDashboardData;
  canManage: boolean;
  // Decided on the server: read-only roles do not reach the remote control (docs/SSO_AND_ENTERPRISE_ADMIN.md).
  mayUseDesk: boolean;
  canExport: boolean;
  exporting: 'csv' | 'json' | null;
  onExport: (format: 'csv' | 'json') => void;
  onReload: () => void;
  exportMessage: Message | null;
};

// The head of the device page: the title with its actions, the counts of the stock and the word to the
// read-only roles. What a card says comes from the summary the server read (§3.3: no behaviour of its own).
export function DevicesHeader({ data, canManage, mayUseDesk, canExport, exporting, onExport, onReload, exportMessage }: Props) {
  const cards: { label: string; value: number; tone?: 'ok' | 'warn' | 'danger' | 'accent' }[] = [
    { label: 'Geräte gesamt', value: data.summary.total, tone: 'accent' },
    { label: 'Online', value: data.summary.online, tone: data.summary.online > 0 ? 'ok' : undefined },
    { label: 'Wartend auf Freigabe', value: data.summary.pending, tone: data.summary.pending > 0 ? 'warn' : undefined },
    { label: 'Offline / Inaktiv', value: data.summary.offline },
    { label: 'Gesperrt', value: data.summary.disabled, tone: data.summary.disabled > 0 ? 'danger' : undefined },
    { label: 'Adresse geändert', value: data.summary.addressAlarms, tone: data.summary.addressAlarms > 0 ? 'danger' : undefined },
  ];
  return (
    <>
      <div className="page-header" id="uebersicht">
        <h1>Geräte</h1>
        <div className="page-actions">
          <button type="button" onClick={onReload}>
            <Icon name="refresh" /> Aktualisieren
          </button>
          {(['csv', 'json'] as const).map((format) =>
            canExport ? (
              <button key={format} type="button" onClick={() => onExport(format)} disabled={exporting !== null}>
                <Icon name="download" /> {exporting === format ? `Exportiere ${format.toUpperCase()}…` : `${format.toUpperCase()} exportieren`}
              </button>
            ) : null,
          )}
          {mayUseDesk ? (
            <Link href="/steuerpult" className="btn btn-primary">
              <Icon name="headset" /> VR-Steuerpult öffnen
            </Link>
          ) : null}
        </div>
        <p className="page-subtitle">
          Die Geräte aller RustDesk-Zonen mit dem Stand ihrer letzten Meldung; „Aktualisieren“ liest den Stand neu
          ein.
          {canManage ? ' In jedem Eintrag ordnen Sie ein Gerät einem Mandanten zu, geben es frei oder sperren es.' : ''}
          {canExport
            ? ' Der gefilterte Bestand lässt sich als CSV- oder JSON-Datei exportieren; jeder Export steht in der Kette.'
            : ''}
          {mayUseDesk ? (
            <>
              {' '}
              Das <span className="devices-nowrap">VR-Steuerpult</span> ist die Fernwartung mit Tastatur, Tastfeld und
              Monitorwahl: Eingaben gehen an die verbundene Sitzung.
            </>
          ) : null}
        </p>
        {messageLine(exportMessage)}
      </div>
      <section className="kpi-grid" aria-label="Geräte-Kennzahlen">
        {cards.map((card) => (
          <div key={card.label} className="kpi-card" data-tone={card.tone}>
            <span className="kpi-label">{card.label}</span>
            <span className="kpi-value">{card.value}</span>
          </div>
        ))}
      </section>
      {!canManage ? (
        <p className="hinweis">
          Schreibgeschützte Ansicht: Zuordnung, Freigabe und Sperre von Geräten sind Eigentümern und Admins vorbehalten.
        </p>
      ) : null}
    </>
  );
}
