'use client';
import Link from 'next/link';
import { useState } from 'react';
import type { ServerOverviewData } from '../../features/admin/serverStatus';
import { Icon } from '../../components/icons';
import { DISPLAY_ZONE_LABEL, displayZoneLabel, formatPageTime } from '../../lib/pageTime';
import { CopyBox } from './copy-box';
import { describeAnchorSetTime, describeLedgerAnchor } from './ledgerText';
import { SsoArticle } from './sso-article';
import styles from './server.module.css';

type Props = {
  overview: ServerOverviewData;
};

export function ServerPanel({ overview: initialOverview }: Props) {
  const [overview, setOverview] = useState<ServerOverviewData>(initialOverview);
  const [refreshing, setRefreshing] = useState(false);

  const reload = async (): Promise<void> => {
    setRefreshing(true);
    try {
      const res = await fetch('/api/admin/server', { cache: 'no-store' });
      if (res.ok) setOverview((await res.json()) as ServerOverviewData);
    } finally {
      setRefreshing(false);
    }
  };

  const { sso, ledger, customerPackage } = overview;
  const zonesWithServer = overview.zones.filter((zone) => zone.hosts.length > 0).length;
  const devicesOnline = overview.zones.reduce((sum, zone) => sum + zone.onlineDevices, 0);
  const anchorSecures = describeLedgerAnchor(ledger);

  return (
    <>
      <div className="page-header">
        <div className={styles.titleBlock}>
          <h1>Server &amp; Pakete</h1>
          <p className="page-subtitle">Zustand der RustDesk-Server, der Domänen-Anmeldung und des Kundenpakets.</p>
        </div>
        <div className={`page-actions ${styles.pageActions}`}>
          <button type="button" onClick={() => void reload()} disabled={refreshing}>
            <Icon name="refresh" /> Aktualisieren
          </button>
          <Link href="/audit" className="btn">
            <Icon name="shield" /> Integrität prüfen
          </Link>
        </div>
      </div>

      <section className="kpi-grid" aria-label="Zustand im Überblick">
        <div className="kpi-card" data-tone={zonesWithServer === overview.zones.length ? 'ok' : 'warn'}>
          <span className="kpi-label">Zonen mit Server</span>
          <span className={`kpi-value ${styles.mono}`}>
            {zonesWithServer} / {overview.zones.length}
          </span>
        </div>
        <div className="kpi-card" data-tone={devicesOnline > 0 ? 'ok' : undefined}>
          <span className="kpi-label">Geräte online</span>
          <span className={`kpi-value ${styles.mono}`}>{devicesOnline}</span>
        </div>
        <div className="kpi-card" data-tone={sso.enabled ? 'ok' : undefined}>
          <span className="kpi-label">Domänen-Anmeldung</span>
          <span className="kpi-value">{sso.enabled ? 'An' : 'Aus'}</span>
        </div>
        {/* The key in force is the strict setting and reads like the neighbouring cards that stand for something
            present and right. Without it, every process that goes without a key lands in the audit log as an
            exception — that is what deserves the warning colour. */}
        <div className="kpi-card" data-tone={overview.requireHardwareKey ? 'ok' : 'warn'}>
          <span className="kpi-label">Hardware-Schlüssel</span>
          <span className="kpi-value">{overview.requireHardwareKey ? 'Pflicht' : 'Optional'}</span>
        </div>
        <div className="kpi-card" data-tone={overview.gatewayConfigured ? 'ok' : undefined}>
          <span className="kpi-label">VR-Gateway</span>
          <span className="kpi-value">{overview.gatewayConfigured ? 'Hinterlegt' : 'Fehlt'}</span>
        </div>
      </section>

      <p className={styles.stripNote}>
        hbbs vermittelt zwischen den Geräten, hbbr leitet Fernwartungen weiter, wenn Geräte sich nicht direkt
        erreichen. Der Hardware-Schlüssel gilt für Eigentümer und Admins (
        <code className={`${styles.mono} ${styles.nowrap}`}>REQUIRE_HARDWARE_KEY</code>); steht die Pflicht auf
        „aus“, wird jeder Vorgang ohne Schlüssel als Ausnahme im Audit-Log vermerkt. Fehlt das VR-Gateway (
        <code className={`${styles.mono} ${styles.nowrap}`}>RUSTDESK_GATEWAY_URL</code>), kann sich das
        VR-Steuerpult nicht verbinden. Für die Zonen darunter gilt: Ein Gerät ist online, wenn es in den letzten 2
        Minuten gemeldet hat.
      </p>

      <section className={styles.cards} aria-label="RustDesk-Server-Zonen">
        {overview.zones.map((zone) => {
          const hasServer = zone.hosts.length > 0;
          return (
            <article key={zone.zone} className="panel">
              <div className="panel-header">
                <h2>{zone.label}</h2>
                <span className={hasServer ? 'pill pill-ok' : 'pill pill-warn'}>
                  {hasServer ? 'Server hinterlegt' : 'Kein Server hinterlegt'}
                </span>
              </div>

              <dl className={styles.rows}>
                <div>
                  <dt>Server-Adressen</dt>
                  <dd>
                    {hasServer ? (
                      zone.hosts.map((host) => (
                        <span key={host} className={`${styles.mono} ${styles.nowrap}`}>
                          {host}
                          {host === zone.hosts[zone.hosts.length - 1] ? '' : ', '}
                        </span>
                      ))
                    ) : (
                      'Keine hinterlegt'
                    )}
                    <p className={styles.setting}>
                      <code className={`${styles.mono} ${styles.nowrap}`}>DEVICE_ZONES</code>, Kennung{' '}
                      <code className={`${styles.mono} ${styles.nowrap}`}>{zone.zone}</code>
                    </p>
                  </dd>
                </div>
                <div>
                  <dt>Geräte</dt>
                  <dd>
                    {zone.totalDevices}
                    {/* Without a device the four zeros say nothing. What online means stands once, above the cards. */}
                    {zone.totalDevices > 0 ? (
                      <>
                        {' '}
                        <span className={styles.detail}>
                          ({zone.onlineDevices} online · {zone.pendingDevices} wartend · {zone.offlineDevices} offline ·{' '}
                          {zone.disabledDevices} gesperrt)
                        </span>
                      </>
                    ) : null}
                  </dd>
                </div>
                <div>
                  <dt>Geräte mit Meldung (24 h)</dt>
                  <dd className={styles.mono}>{zone.heartbeatsLast24h}</dd>
                </div>
                <div>
                  <dt>Zuletzt gemeldet ({DISPLAY_ZONE_LABEL})</dt>
                  <dd className={styles.mono}>
                    {zone.lastHeartbeatAt ? formatPageTime(zone.lastHeartbeatAt) : 'Noch keine Meldung'}
                  </dd>
                </div>
              </dl>
            </article>
          );
        })}
      </section>

      <section className={styles.cardsWide} aria-label="Domänen-Anmeldung, Kundenpaket und Audit-Log">
        <SsoArticle sso={sso} off={overview.ssoOff} consoleOrigin={overview.consoleOrigin} className={styles.ssoCard} />

        <article className={`panel ${styles.package}`}>
          <div className="panel-header">
            <h2>Kundenpaket</h2>
            <span className="pill pill-info">Version {customerPackage.version}</span>
          </div>
          <p className="panel-desc">
            Installationspaket für RustDesk {customerPackage.version} und der Befehl, der den QR-Code für die
            RustDesk-App erzeugt. Die Befehle werden im Hauptordner des Projekts ausgeführt.
          </p>

          <dl className={styles.rows}>
            <div>
              <dt>Datei</dt>
              <dd className={styles.mono}>{customerPackage.archiveName}</dd>
            </div>
            <div>
              <dt>Für</dt>
              <dd>
                {customerPackage.platforms.map((platform) => (
                  <div key={platform}>{platform}</div>
                ))}
              </dd>
            </div>
          </dl>

          <CopyBox label="Prüfsumme (SHA-256) des Windows-Installers" value={customerPackage.installerSha256} />
          <CopyBox label="Kundenpaket bauen" value={customerPackage.buildCommand} />
          <CopyBox
            label="QR-Code für die RustDesk-App erzeugen"
            value={customerPackage.qrCommand}
            note="„<zone-host>“ und „<pub-key>“ durch die eigene Server-Adresse und den öffentlichen Schlüssel ersetzen."
          />
        </article>

        <article className={`panel ${styles.auditCard}`}>
          <div className="panel-header">
            <h2>Audit-Log</h2>
            <Link href="/audit" className="btn">
              Zum Audit-Log
            </Link>
          </div>
          <dl className={styles.figures}>
            <div>
              <dt>Einträge</dt>
              <dd className={styles.mono}>{ledger.totalEntries}</dd>
            </div>
            <div>
              <dt>Letzter Eintrag</dt>
              <dd className={styles.mono}>#{ledger.headSeq}</dd>
            </div>
            <div>
              <dt>Außerhalb der Datenbank gesichert bis</dt>
              <dd>
                {anchorSecures}
                {ledger.anchorCreatedAt ? (
                  <span className={`${styles.detail} ${styles.detailBlock}`}>
                    {describeAnchorSetTime(ledger)}{' '}
                    <span className={styles.nowrap}>
                      {formatPageTime(ledger.anchorCreatedAt)}{' '}{displayZoneLabel(ledger.anchorCreatedAt)}
                    </span>
                  </span>
                ) : ledger.anchorSeq === null && ledger.totalEntries > 0 ? (
                  <span className={styles.detail}> – ohne Anker werden dem Audit-Log keine Einträge hinzugefügt.</span>
                ) : null}
              </dd>
            </div>
          </dl>
        </article>
      </section>
    </>
  );
}
