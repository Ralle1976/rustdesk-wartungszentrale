'use client';
import { useState } from 'react';
import { postAdminAction } from '../../features/admin/clientAction';
import type { AdminDeviceRow, DevicesDashboardData } from '../../features/admin/devices';
import { unassignVerdict } from '../../features/devices/unassignRule';
import type { Message } from '../../components/message-line';
import { useFocusWhenReady } from '../../components/focus-when-ready';
import { deviceName } from './devices-labels';
import { unassignButtonId } from './devices-row';

type Options = {
  reload: () => Promise<DevicesDashboardData | null>;
  setListMessage: (message: Message | null) => void;
};

// The state machine of "Zuruecknehmen" (§4.7): the row asks, the hook answers. It holds the device whose
// question is open, sends the one call and reads the answer. On a failure the list is read again, and the
// focus returns to the button of the row when the fresh row still offers the step — after a refusal that
// happened before the row moved, the button is still there; after a 409 the row has moved and the fresh
// check finds nothing to focus.
export function useUnassignRun({ reload, setListMessage }: Options) {
  const [askingId, setAskingId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const focusUnassignButton = useFocusWhenReady();

  // The question is answered: the button of the row takes the focus back, whatever the answer was.
  const cancel = (deviceId: string): void => {
    setAskingId(null);
    focusUnassignButton(unassignButtonId(deviceId));
  };

  const run = async (device: AdminDeviceRow): Promise<void> => {
    setAskingId(null);
    setListMessage(null);
    setBusyId(device.id);
    try {
      const res = await postAdminAction<{ ledgerSeq: string }>('/api/admin/devices', {
        action: 'unassign', deviceId: device.id,
      });
      await reload();
      setListMessage({
        kind: 'notice',
        text: `Zuordnung von Gerät ${deviceName(device)} zurückgenommen (Protokoll-Eintrag #${res.ledgerSeq}).`,
      });
    } catch (err) {
      const fresh = await reload();
      setListMessage({ kind: 'error', text: err instanceof Error ? err.message : 'Zurücknehmen fehlgeschlagen.' });
      const row = fresh?.devices.find((d) => d.id === device.id && unassignVerdict({ state: d.state, tenant_id: d.tenantId }).ok);
      if (row) focusUnassignButton(unassignButtonId(device.id));
    } finally {
      setBusyId(null);
    }
  };

  return { askingId, busyId, ask: (deviceId: string) => setAskingId(deviceId), cancel, run };
}
