'use client';
import Link from 'next/link';
import type { AdminTenantRow } from '../../features/admin/devices';
import { RowConfirm } from '../../components/row-confirm';
import { messageLine, type Message } from '../../components/message-line';
import { tenantLabel } from './devices-labels';
import type { BatchMessage } from './devices-labels';

type Props = {
  // How many devices of the current filter are chosen (§3.1.6).
  selectedCount: number;
  // 'mixed' turns the select off with its hint; null when nothing is chosen.
  zoneState: 'mixed' | 'single' | null;
  // The tenants of the chosen zone; [] when mixed or none chosen.
  tenants: AdminTenantRow[];
  tenantId: string;
  onTenantChange: (tenantId: string) => void;
  busy: boolean;
  asking: boolean;
  onAsk: () => void;
  onConfirm: () => void;
  onCancelAsk: () => void;
  // Clears the whole selection; the cancel of the question keeps it.
  onClearSelection: () => void;
  // The answer of the last run, built by batchMessageOf; null while none stands.
  result: BatchMessage | null;
};

// The Sammel-Freigabe over the table (§3.1.6): counter, tenant select, the release question and the answer
// with its per-device lines. It stands above the table, where the selection is made.
export function DevicesBatchBar({
  selectedCount,
  zoneState,
  tenants,
  tenantId,
  onTenantChange,
  busy,
  asking,
  onAsk,
  onConfirm,
  onCancelAsk,
  onClearSelection,
  result,
}: Props) {
  const tenant = tenants.find((t) => t.id === tenantId) ?? null;
  const tenantName = tenant ? tenantLabel(tenants, tenant.id) : '';

  return (
    <section className="panel" aria-label="Sammel-Freigabe">
      <div className="panel-header">
        <div>
          <h2>Sammel-Freigabe ({selectedCount} ausgewählt)</h2>
          <p className="panel-desc">
            Wartende Geräte einem Mandanten zuordnen und freigeben — bis zu 100 in einem Durchgang.
          </p>
        </div>
      </div>
      {zoneState === 'mixed' ? (
        <p className="hinweis">Ein Mandant gehört zu einer Zone. Bitte nur Geräte einer Zone auswählen.</p>
      ) : null}
      {zoneState === 'single' && tenants.length === 0 ? (
        <p className="hinweis">Kein passender Mandant für diese Zone. Legen Sie unten einen an.</p>
      ) : null}
      <div className="inline-form">
        <label>
          Mandant
          <select
            aria-label="Mandant für die Sammel-Freigabe"
            value={tenantId}
            disabled={zoneState !== 'single' || tenants.length === 0}
            onChange={(e) => onTenantChange(e.target.value)}
          >
            <option value="">Mandant wählen …</option>
            {tenants.map((t) => (
              <option key={t.id} value={t.id}>
                {tenantLabel(tenants, t.id)}
              </option>
            ))}
          </select>
        </label>
        <button type="button" className="btn-primary" disabled={busy || zoneState !== 'single' || !tenantId} onClick={onAsk}>
          Auswahl freigeben
        </button>
        <button type="button" disabled={busy} onClick={onClearSelection}>
          Auswahl aufheben
        </button>
      </div>
      {zoneState === 'single' && !tenantId && tenants.length > 0 ? (
        <p className="cell-sub">Bitte Mandant wählen.</p>
      ) : null}
      {asking && tenant ? (
        <RowConfirm
          label="Zuordnen und freigeben"
          question={`${selectedCount} Geräte dem Mandanten „${tenantName}“ zuordnen und freigeben? Eine Zuordnung lässt sich nicht rückgängig machen.`}
          busy={busy}
          onConfirm={onConfirm}
          onCancel={onCancelAsk}
        />
      ) : null}
      {result ? messageLine(result) : null}
      {result ? (
        <div className="cell-sub" role="list" aria-label="Ergebnis der Sammel-Freigabe">
          {result.lines.map((line) => (
            <div role="listitem" key={line}>
              {line}
            </div>
          ))}
        </div>
      ) : null}
      {result?.link ? (
        <p className="cell-sub">
          <Link href={result.link}>Einträge dieser Aktion im Audit-Log</Link>
        </p>
      ) : null}
    </section>
  );
}
