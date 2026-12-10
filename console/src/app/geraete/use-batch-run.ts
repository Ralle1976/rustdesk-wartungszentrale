'use client';
import { useState } from 'react';
import { postAdminAction } from '../../features/admin/clientAction';
import type { AdminDeviceRow, DevicesDashboardData } from '../../features/admin/devices';
import { BATCH_MAX } from '../../features/devices/assignRule';
import type { Message } from '../../components/message-line';
import { batchMessageOf, type BatchMessage } from './devices-labels';

type BatchOutcomeBody = Parameters<typeof batchMessageOf>[0];

type Options = {
  // The display name of the signed-in person: the unknown-result hint names it in its audit search link.
  actorName: string;
  // Reads the list again and hands the fresh rows back, so that the selection can follow the new state.
  reload: () => Promise<DevicesDashboardData | null>;
  // The rows of the list as they stand: what the selection falls back to when the reload failed.
  readDevices: () => AdminDeviceRow[];
  // The message line of the list: the cap and the unknown result speak there.
  setListMessage: (message: Message | null) => void;
};

// The state machine of the Sammel-Freigabe (§3.1.6): the chosen devices, the tenant of the run, the question,
// the run itself and its answer. It lives here alone so that the panel keeps to its orchestration; the words
// of the answer are the ones of devices-labels.
export function useBatchRun({ actorName, reload, readDevices, setListMessage }: Options) {
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [tenantId, setTenantId] = useState('');
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<BatchMessage | null>(null);

  // The devices still waiting among the chosen ones: the selection that a reload keeps.
  const keepPending = (fresh: DevicesDashboardData | null, chosen: Set<string>): Set<string> => {
    const rows = fresh ? fresh.devices : readDevices();
    const next = new Set<string>();
    for (const id of chosen) {
      const row = rows.find((d) => d.id === id);
      if (row && row.state === 'pending') next.add(id);
    }
    return next;
  };

  // At the cap no further box turns on; the sentence under the table says why.
  const toggle = (deviceId: string): void => {
    setResult(null);
    setSelected((prev) => {
      if (prev.has(deviceId)) {
        const next = new Set(prev);
        next.delete(deviceId);
        return next;
      }
      if (prev.size >= BATCH_MAX) {
        setListMessage({
          kind: 'error',
          text: 'Höchstens 100 Geräte je Anmeldung. Die übrigen bitte in einem zweiten Durchgang wählen.',
        });
        return prev;
      }
      return new Set(prev).add(deviceId);
    });
  };

  // The clear of the bar: everything of the run goes, not only the boxes.
  const clear = (): void => {
    setSelected(new Set());
    setTenantId('');
    setResult(null);
    setAsking(false);
  };

  // The run itself (§3.1.6): ask, send once, read the answer. A refusal before the first device keeps the
  // selection; without an answer the list is read again and the sentence says so instead of claiming success.
  const run = async (): Promise<void> => {
    setAsking(false);
    setResult(null);
    setListMessage(null);
    setBusy(true);
    const chosen = selected;
    const sentAt = new Date().toISOString();
    try {
      const outcome = await postAdminAction<BatchOutcomeBody>('/api/admin/devices', {
        action: 'assign_batch',
        tenantId,
        deviceIds: [...chosen],
      });
      const fresh = await reload();
      setResult(batchMessageOf(outcome));
      setSelected(keepPending(fresh, chosen));
    } catch (err) {
      const status = (err as { status?: number }).status;
      if (status === 400 || status === 401 || status === 403 || status === 404) {
        // Refused before the first device: no entry, no change, the selection stays.
        setListMessage({ kind: 'error', text: err instanceof Error ? err.message : 'Sammel-Freigabe abgelehnt.' });
      } else {
        const fresh = await reload();
        setSelected(keepPending(fresh, chosen));
        setListMessage({
          kind: 'error',
          text: 'Das Ergebnis ist unbekannt. Die Liste wurde neu geladen; bitte prüfen Sie den Zustand der Geräte.',
        });
        setResult({
          kind: 'error',
          text: 'Das Ergebnis ist unbekannt.',
          link: `/audit?action=device_assign&actor=${encodeURIComponent(actorName)}&from=${encodeURIComponent(sentAt)}`,
          lines: [],
        });
      }
    } finally {
      setBusy(false);
    }
  };

  return {
    selected,
    setSelected,
    tenantId,
    setTenantId,
    asking,
    busy,
    result,
    toggle,
    clear,
    ask: () => setAsking(true),
    cancelAsk: () => setAsking(false),
    run,
  };
}
