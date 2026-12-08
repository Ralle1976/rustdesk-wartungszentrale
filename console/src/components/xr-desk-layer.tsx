'use client';

import { useEffect, useRef, useState } from 'react';
import styles from '../app/steuerpult/steuerpult.module.css';
import {
  CAMERA_PRESETS,
  STATUS_META,
  type CameraPresetId,
  type CommandCenterDevice,
  type QuickActionId,
} from '../features/vr-desk/commandCenterState';
import type { ControlDesk } from '../features/vr-desk/desk';
import type { DeskSession } from '../features/vr-desk/deskSession';
import type { XrDesk, XrSceneState } from '../features/vr-desk/xrDeskScene';
import { JoinedText } from './joined-text';

// The faces the panels are painted with; the room is painted again once they are there.
const PANEL_FACES = [
  '400 16px "IBM Plex Sans"',
  '600 16px "IBM Plex Sans"',
  '700 16px "IBM Plex Sans"',
  '400 16px "IBM Plex Mono"',
  '600 16px "IBM Plex Mono"',
];

type XrDeskLayerProps = {
  desk: ControlDesk;
  monitors?: number;
  lines: readonly string[];
  session: DeskSession;
  onSelectDevice?: (device: CommandCenterDevice) => void;
  onQuickAction?: (action: QuickActionId, device: CommandCenterDevice) => void;
  onLine?: (line: string) => void;
};

export function XrDeskLayer({
  desk,
  monitors = 4,
  lines,
  session,
  onSelectDevice,
  onQuickAction,
  onLine,
}: XrDeskLayerProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const sceneRef = useRef<XrDesk | null>(null);
  const linesRef = useRef<readonly string[]>(lines);
  const sessionRef = useRef(session);
  const onSelectDeviceRef = useRef(onSelectDevice);
  const onQuickActionRef = useRef(onQuickAction);
  const onLineRef = useRef(onLine);

  const [sceneState, setSceneState] = useState<XrSceneState | null>(null);
  const [curvature, setCurvature] = useState(3);
  const [preset, setPreset] = useState<CameraPresetId>('overview');

  useEffect(() => {
    onSelectDeviceRef.current = onSelectDevice;
    onQuickActionRef.current = onQuickAction;
    onLineRef.current = onLine;
  }, [onSelectDevice, onQuickAction, onLine]);

  useEffect(() => {
    let alive = true;
    const load = async (): Promise<void> => {
      const { createXrDesk } = await import('../features/vr-desk/xrDeskScene');
      const canvas = canvasRef.current;
      if (!alive || canvas === null) return;
      const scene = createXrDesk({
        canvas,
        desk,
        monitors,
        lines: linesRef.current,
        session: sessionRef.current,
        onChange: (next) => {
          setSceneState(next);
          setCurvature(next.curvature);
          setPreset(next.preset);
        },
        onSelectDevice: (device) => onSelectDeviceRef.current?.(device),
        onQuickAction: (action, device) => onQuickActionRef.current?.(action, device),
        onLine: (line) => onLineRef.current?.(line),
      });
      if (!alive) {
        scene.dispose();
        return;
      }
      sceneRef.current = scene;
    };
    void load();
    return () => {
      alive = false;
      sceneRef.current?.dispose();
      sceneRef.current = null;
    };
  }, [desk, monitors]);

  useEffect(() => {
    linesRef.current = lines;
    sceneRef.current?.setLines(lines);
  }, [lines]);

  useEffect(() => {
    sessionRef.current = session;
    sceneRef.current?.setSession(session);
  }, [session]);

  useEffect(() => {
    let alive = true;
    // The panels are textures: they keep the typeface they were first painted with, so they are painted again.
    void Promise.all(PANEL_FACES.map((face) => document.fonts.load(face))).then(() => {
      if (alive) sceneRef.current?.setLines(linesRef.current);
    });
    return () => {
      alive = false;
    };
  }, []);

  const setBend = (value: number): void => {
    const next = Math.max(1, Math.min(5, value));
    setCurvature(next);
    sceneRef.current?.setCurvature(next);
  };

  const applyPreset = (nextPreset: CameraPresetId): void => {
    setPreset(nextPreset);
    sceneRef.current?.setPreset(nextPreset);
  };

  const activeStatus = sceneState?.activeDeviceStatus ?? 'online';
  const statusMeta = STATUS_META[activeStatus];
  const monitorView = sceneState?.monitorView ?? 'all';

  return (
    <section
      className={`xr-desk ${styles.xrStage}`}
      aria-label="3D-Raum"
      data-active-device={sceneState?.activeDeviceId ?? 'srv-prod-01'}
      data-preset={preset}
    >
      <div className={styles.xrHeader}>
        <h2 className={styles.xrTitle}>3D-Raum</h2>
        <div className={styles.pills}>
          <span className={styles.devicePill} data-status={activeStatus}>
            {statusMeta.shape} Beispiel: {sceneState?.activeDeviceHostname ?? 'srv-prod-01'} ({statusMeta.label})
          </span>
          <span className={styles.devicePill}>
            {monitorView === 'all' ? `Alle ${monitors} Monitore` : `Monitor ${monitorView}`}
          </span>
        </div>

        {/* The views share the row with the title, the state and the way into the headset: the head of the room
            takes one line, not one per layer, and no bar ends a few pixels before the button of the row above. */}
        <div className={`xr-preset-bar ${styles.presetBar}`} role="group" aria-label="Kamera-Ansichten">
          <span className={styles.presetLabel} aria-hidden="true">Ansicht</span>
          {CAMERA_PRESETS.map((item) => (
            <button
              key={item.id}
              type="button"
              className={styles.presetBtn}
              aria-pressed={preset === item.id}
              onClick={() => applyPreset(item.id)}
            >
              {item.label}
            </button>
          ))}
        </div>

        <button
          type="button"
          className={styles.studioButtonPrimary}
          onClick={() => { void sceneRef.current?.enterImmersive(); }}
        >
          Ins Headset
        </button>
      </div>

      {/* The answer to every click stands above the picture, where it is read without looking down. */}
      <div className={styles.readouts}>
        <div className={styles.readoutCard} data-kind="action" aria-live="polite">
          <span className={styles.readoutLabel}>Letzte Aktion</span>
          <span className={styles.readoutValue} data-testid="xr-last-action">
            <JoinedText text={sceneState?.lastAction ?? 'Noch keine Aktion'} />
          </span>
        </div>
        <div className={styles.readoutCard} data-kind="hover" aria-live="polite">
          <span className={styles.readoutLabel}>Zeiger über</span>
          <span className={styles.readoutValue} data-testid="xr-hover-target">
            {sceneState?.hoverLabel ?? 'Nichts — der Mauszeiger steht außerhalb der Tafeln'}
          </span>
        </div>
      </div>

      <canvas
        ref={canvasRef}
        className={`xr-desk-canvas ${styles.xrCanvas}`}
        width={1280}
        height={800}
        data-hit-anchors={JSON.stringify(sceneState?.hitAnchors ?? {})}
      />

      <div className={styles.xrControls}>
        <div className="desk-row">
          <button type="button" className="key" onClick={() => setBend(curvature - 1)}>Krümmung −</button>
          <button type="button" className="key" onClick={() => setBend(curvature + 1)}>Krümmung +</button>
          {/* The step counts from flat to strongly curved: the number alone says nothing about how much. */}
          <span className={styles.curvatureBadge} title="1 ist flach, 5 ist am stärksten gekrümmt">
            Krümmung {curvature} von 5
          </span>
          <button type="button" className="key" onClick={() => sceneRef.current?.recenter()}>
            Ansicht zurücksetzen
          </button>
        </div>
      </div>

      <p className={`hinweis ${styles.xrNotice}`} role="note" data-mode={sceneState?.mode ?? 'laden'}>
        {sceneState?.message ?? 'Der 3D-Raum lädt.'}
      </p>
    </section>
  );
}
