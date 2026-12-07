'use client';

import { useCallback } from 'react';
import { useSyncExternalStore } from 'react';
import type { RustDeskTransport, TransportStatus } from '../features/vr-desk/rustdeskTransport';

// The line to the far machine, read at a glance: the state of the connection and the numbers of the work. A
// technician must see at once that the keystrokes go nowhere, so the state is a word and not a colour alone.
const LABELS: Record<TransportStatus, string> = {
  offline: 'Getrennt',
  connecting: 'Verbindet',
  online: 'Verbunden',
  reconnecting: 'Verbindung wird wiederhergestellt',
};

export function DeskTransport({
  transport,
  gateway,
  readOnly = false,
}: {
  transport: RustDeskTransport;
  gateway: string;
  readOnly?: boolean;
}) {
  // The snapshot of the transport is a new object only when a number moved, so the store can compare by identity.
  const subscribe = useCallback((listener: () => void) => transport.subscribe(listener), [transport]);
  const snapshot = useCallback(() => transport.state(), [transport]);
  const state = useSyncExternalStore(subscribe, snapshot, snapshot);

  if (readOnly) {
    return (
      <div className="desk-transport" role="status" aria-live="polite" data-status="readonly">
        <span className="mark">Transport:</span>
        <span className="desk-transport-state">Nur lesen — Ihre Rolle darf nicht fernsteuern</span>
      </div>
    );
  }

  const withoutGateway = gateway === '';
  // A button that could do nothing is switched off: while the line is up or coming up there is nothing to open,
  // and a line that is down has nothing to cut.
  const canConnect = !withoutGateway && state.status === 'offline';
  const canDisconnect = state.status !== 'offline';
  return (
    <div className="desk-transport" role="status" aria-live="polite" data-status={state.status}>
      <span className="mark">Transport:</span>
      <span className="desk-transport-state">{withoutGateway ? 'Kein Gateway eingerichtet' : LABELS[state.status]}</span>
      <span>Gesendet {state.sent}</span>
      <span>Warteschlange {state.queued}</span>
      {state.dropped > 0 ? <span>Verworfen {state.dropped}</span> : null}
      {state.skipped > 0 ? <span>Nur lokal {state.skipped}</span> : null}
      {state.lastError !== null ? <span className="fehler">{state.lastError}</span> : null}
      <span className="desk-row">
        <button type="button" className="key" disabled={!canConnect} onClick={() => transport.connect()}>Verbinden</button>
        <button type="button" className="key" disabled={!canDisconnect} onClick={() => transport.disconnect()}>Trennen</button>
      </span>
    </div>
  );
}
