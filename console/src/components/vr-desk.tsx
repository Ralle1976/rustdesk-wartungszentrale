'use client';

import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import styles from '../app/steuerpult/steuerpult.module.css';
import type { CommandCenterDevice, QuickActionId } from '../features/vr-desk/commandCenterState';
import { describe } from '../features/vr-desk/commands';
import { ControlDesk, type DeskState } from '../features/vr-desk/desk';
import { RustDeskTransport } from '../features/vr-desk/rustdeskTransport';
import { createWebSocketWire } from '../features/vr-desk/rustdeskWire';
import { inputOutcome, type DeskSession } from '../features/vr-desk/deskSession';
import { DeskKeyboard } from './desk-keyboard';
import { DeskLog } from './desk-log';
import { DeskMonitors } from './desk-monitors';
import { DeskTrackpad } from './desk-trackpad';
import { DeskTransport } from './desk-transport';
import { XrDeskLayer } from './xr-desk-layer';

const LOG_LINES = 50;
// The writing of the panels of the room needs about 900 px of picture to be read, which a window of this width
// gives. Below it there is no room and no switch for it: the panel of the desk is the working surface there.
const ROOM_MEDIA = '(min-width: 1200px)';

export function VrDesk({
  monitors = 4,
  gatewayUrl = '',
  readOnly = false,
}: {
  monitors?: number;
  gatewayUrl?: string;
  readOnly?: boolean;
}) {
  const [lines, setLines] = useState<string[]>([]);
  const [transport] = useState(() => new RustDeskTransport({
    createWire: () => {
      if (gatewayUrl === '') throw new Error('Kein Gateway eingerichtet');
      return createWebSocketWire(gatewayUrl)();
    },
  }));
  const [desk] = useState(() => new ControlDesk((command) => {
    // The protocol says what was done and what became of it. Without a line nothing is handed to the transport.
    const onLine = gatewayUrl !== '' && !readOnly;
    const outcome = inputOutcome({ status: transport.state().status, hasGateway: gatewayUrl !== '', readOnly });
    const note = outcome === 'gesendet' ? '' : ` — ${outcome}`;
    setLines((old) => [...old, `${describe(command)}${note}`].slice(-LOG_LINES));
    if (onLine) transport.send(command);
  }, monitors));
  const [state, setState] = useState<DeskState>(() => desk.state());
  const subscribe = useCallback((listener: () => void) => transport.subscribe(listener), [transport]);
  const snapshot = useCallback(() => transport.state(), [transport]);
  const line = useSyncExternalStore(subscribe, snapshot, snapshot);

  const session = useMemo<DeskSession>(
    () => ({ status: line.status, hasGateway: gatewayUrl !== '', readOnly }),
    [line.status, gatewayUrl, readOnly],
  );

  // The defaults need the width. Until the browser has measured, neither the panel nor the room is drawn, so the
  // server and the first render agree. A choice of the user stands; without one the width decides.
  const [wide, setWide] = useState<boolean | null>(null);
  const [roomChoice, setRoomChoice] = useState<boolean | null>(null);
  const [panelChoice, setPanelChoice] = useState<boolean | null>(null);
  // A choice stands only where the room exists: a window that gets narrow drops the room, whatever was chosen.
  const roomOpen = wide === true && (roomChoice ?? true);
  const panelOpen = !readOnly && (panelChoice ?? !(wide ?? true));

  useEffect(() => {
    const query = window.matchMedia(ROOM_MEDIA);
    const apply = (): void => setWide(query.matches);
    apply();
    query.addEventListener('change', apply);
    return () => query.removeEventListener('change', apply);
  }, []);

  useEffect(() => {
    const unsubscribe = desk.subscribe(() => setState(desk.state()));
    if (gatewayUrl !== '') transport.connect();
    return () => {
      unsubscribe();
      desk.dispose();
      transport.dispose();
    };
  }, [desk, transport, gatewayUrl]);

  useEffect(() => {
    if (state.enabled !== panelOpen) desk.toggle();
  }, [desk, panelOpen, state.enabled]);

  // A line the room adds itself, as the refusal of a reader's input, goes into the protocol like any other.
  const appendLine = useCallback((line: string) => setLines((old) => [...old, line].slice(-LOG_LINES)), []);

  const handleSelectDevice = useCallback((device: CommandCenterDevice) => {
    setLines((old) => [...old, `Beispielgerät angezeigt: ${device.hostname} (${device.zone}) · Sitzung unverändert`].slice(-LOG_LINES));
  }, []);

  const handleQuickAction = useCallback((action: QuickActionId, device: CommandCenterDevice) => {
    if (action === 'disconnect') {
      // Ending a line that is not there would be a protocol line about nothing.
      if (transport.state().status === 'offline') {
        setLines((old) => [...old, 'Nichts zu trennen: keine Sitzung verbunden'].slice(-LOG_LINES));
        return;
      }
      transport.disconnect();
      setLines((old) => [...old, 'Sitzung getrennt'].slice(-LOG_LINES));
    } else if (action === 'restart-service') {
      // Nothing sends a restart: the log must not read as if one had been requested. It names the reason in words
      // a person can act on: no restart command is stored for this device.
      setLines((old) => [...old, `Dienst-Neustart nicht ausgeführt: kein Neustart-Befehl für ${device.hostname} hinterlegt`].slice(-LOG_LINES));
    }
  }, [transport]);

  return (
    <div className={styles.deskWrap}>
      {/* The switches of the panel and of the room stand only where the room is. Below, the panel is the page and
          has no switch; a reader gets no switch for the panel. */}
      {wide === true ? (
        <div className={styles.controlStrip}>
          {!readOnly ? (
            <button
              type="button"
              className={styles.studioButton}
              aria-pressed={panelOpen}
              title="Tastatur, Tastfeld und Protokoll als Webseite, ohne 3D"
              onClick={() => setPanelChoice(!panelOpen)}
            >
              {panelOpen ? 'Bedienfeld ausblenden' : 'Bedienfeld einblenden'}
            </button>
          ) : null}
          <button
            type="button"
            className={styles.studioButton}
            aria-pressed={roomOpen}
            title="Beispielgeräte, Telemetrie, Schnellbefehle und Tastatur als Raum"
            onClick={() => setRoomChoice(!roomOpen)}
          >
            {roomOpen ? '3D-Raum ausblenden' : '3D-Raum einblenden'}
          </button>
        </div>
      ) : null}

      <div className={styles.transportWrap}>
        <DeskTransport transport={transport} gateway={gatewayUrl} readOnly={readOnly} />
      </div>

      {wide === null ? <div className={styles.deskBoot} aria-hidden="true" /> : null}

      {panelOpen ? (
        <section className="desk" aria-label="Bedienfeld">
          {/* The monitors over the keyboard on the left, the pad and the protocol on the right. Where the width
              does not allow the side beside the keyboard, it moves under it. */}
          <div className="desk-body">
            <div className="desk-main">
              <DeskMonitors desk={desk} monitors={monitors} monitor={state.monitor} />
              <DeskKeyboard desk={desk} modifiers={state.modifiers} />
            </div>
            <div className="desk-side">
              <DeskTrackpad desk={desk} />
              <DeskLog lines={lines} onClear={() => setLines([])} />
            </div>
          </div>
        </section>
      ) : null}

      {roomOpen && wide !== null ? (
        <XrDeskLayer
          desk={desk}
          monitors={monitors}
          lines={lines}
          session={session}
          onSelectDevice={handleSelectDevice}
          onQuickAction={handleQuickAction}
          onLine={appendLine}
        />
      ) : null}
    </div>
  );
}
