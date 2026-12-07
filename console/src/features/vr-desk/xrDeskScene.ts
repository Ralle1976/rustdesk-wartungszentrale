import * as THREE from 'three';
import { cameraStep } from './cameraMotion';
import {
  PANEL_TEX,
  buildAllRegions,
  hitTestPanel,
  paintCenterPanel,
  paintDeskPanel,
  paintLeftPanel,
  paintRightPanel,
  paintStudioFloor,
  type CommandCenterRenderModel,
  type PanelRegions,
} from './commandCenterPanels';
import {
  CAMERA_PRESETS,
  DARK_STUDIO,
  DEFAULT_DEVICES,
  INITIAL_AUDIT_ENTRIES,
  auditHashFor,
  formatAuditTime,
  type AuditEntry,
  type CameraPresetId,
  type CommandCenterDevice,
  type DeviceFilter,
  type HitRegion,
  type MonitorView,
  type PanelId,
  type QuickActionId,
} from './commandCenterState';
import type { ControlDesk } from './desk';
import { requestHeadset } from './headsetSession';
import { CHORDS, charFor } from './keyboard';
import { inputOutcome, readerLine, sessionNote, statusMessage, type DeskSession } from './deskSession';
import { PANEL_IDS, createPanelCanvases } from './panelCanvases';
import { mayPaint } from './xrDeskTexture';
import { MIDDLE_STEP, bendPoint, clampStep, transformFor } from './xrPlacement';

export type XrMode = 'preview' | 'immersive' | 'no-webgl' | 'no-xr';

export type XrSceneState = {
  mode: XrMode;
  message: string;
  curvature: number;
  preset: CameraPresetId;
  activeDeviceId: string;
  activeDeviceHostname: string;
  activeDeviceStatus: CommandCenterDevice['status'];
  monitorView: MonitorView;
  hoverLabel: string | null;
  lastAction: string;
  hitAnchors: Readonly<Record<string, { nx: number; ny: number }>>;
};

// Which panel a close view is about; the overall view has none.
const FOCUS_PANEL: Partial<Record<CameraPresetId, PanelId>> = {
  center: 'center',
  devices: 'left',
  audit: 'right',
  keyboard: 'desk',
};

// How a pad action names itself; the old English name goes away with the panels that still carry it.
const PAD_PREFIX = /^(Trackpad|Tastfeld): /;

export type XrDeskOptions = {
  canvas: HTMLCanvasElement;
  desk: ControlDesk;
  monitors?: number;
  lines?: readonly string[];
  devices?: readonly CommandCenterDevice[];
  session?: DeskSession;
  onChange?: (state: XrSceneState) => void;
  onSelectDevice?: (device: CommandCenterDevice) => void;
  onQuickAction?: (action: QuickActionId, device: CommandCenterDevice) => void;
  // A refused input is a line of the protocol as well.
  onLine?: (line: string) => void;
};

export type XrDesk = {
  state(): XrSceneState;
  setLines(lines: readonly string[]): void;
  setSession(session: DeskSession): void;
  setCurvature(value: number): void;
  setPreset(preset: CameraPresetId): void;
  setRemoteFrame(frame: CanvasImageSource | null): void;
  selectDevice(deviceId: string): void;
  recenter(): void;
  enterImmersive(): Promise<void>;
  dispose(): void;
};

export type PanelGeometrySpec = {
  id: PanelId;
  width: number;
  height: number;
  position: readonly [number, number, number];
  rotation: readonly [number, number, number];
  segmentsX: number;
};

// The geometry of the rig, in metres and degrees: a monitor curved around the operator in the middle, a wing on
// each side turned inward by 32 degrees, and a desk below, tilted toward the operator by 24 degrees.
const DEG = Math.PI / 180;

export const COMMAND_CENTER_PANEL_SPECS: Readonly<Record<PanelId, PanelGeometrySpec>> = {
  center: {
    id: 'center',
    width: 1.24,
    height: 0.72,
    position: [0, 0.24, -0.26],
    rotation: [0, 0, 0],
    segmentsX: 48,
  },
  left: {
    id: 'left',
    width: 0.64,
    height: 0.72,
    position: [-0.94, 0.24, -0.04],
    rotation: [0, 32 * DEG, 0],
    segmentsX: 1,
  },
  right: {
    id: 'right',
    width: 0.64,
    height: 0.72,
    position: [0.94, 0.24, -0.04],
    rotation: [0, -32 * DEG, 0],
    segmentsX: 1,
  },
  desk: {
    id: 'desk',
    width: 1.46,
    height: 0.48,
    position: [0, -0.39, 0.26],
    rotation: [-24 * DEG, 0, 0],
    segmentsX: 1,
  },
};

export type CommandCenterRig = {
  scene: THREE.Scene;
  rig: THREE.Group;
  panels: Record<PanelId, THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>>;
  interactiveMeshes: THREE.Mesh[];
  setFocus(focused: PanelId | undefined, inHeadset: boolean): void;
  applyCurvature(curvatureStep: number): void;
  dispose(): void;
};

// Builds the rig of four panels with materials that take no light: nothing is lit, so nothing is computed for it.
export function buildCommandCenterRig(
  textures: Partial<Record<PanelId, THREE.Texture>> = {},
  floorTexture: THREE.Texture | null = null,
): CommandCenterRig {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(DARK_STUDIO.bg);

  const rig = new THREE.Group();
  rig.name = 'vr-command-center-rig';
  scene.add(rig);

  const disposableGeometries: THREE.BufferGeometry[] = [];
  const disposableMaterials: THREE.Material[] = [];

  const bezelMaterial = new THREE.MeshBasicMaterial({ color: DARK_STUDIO.panel });
  const borderMaterial = new THREE.MeshBasicMaterial({ color: DARK_STUDIO.border });
  const accentMaterial = new THREE.MeshBasicMaterial({ color: DARK_STUDIO.accent });
  disposableMaterials.push(bezelMaterial, borderMaterial, accentMaterial);

  const panels = {} as Record<PanelId, THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>>;
  const interactiveMeshes: THREE.Mesh[] = [];

  // Unit vertex cache for the curved center panel so curvature updates allocate zero typed arrays.
  let centerUnitX: Float32Array | null = null;
  let centerUnitY: Float32Array | null = null;
  let centerBezelUnitX: Float32Array | null = null;
  let centerBezelUnitY: Float32Array | null = null;
  let centerBezelGeo: THREE.PlaneGeometry | null = null;

  for (const id of PANEL_IDS) {
    const spec = COMMAND_CENTER_PANEL_SPECS[id];
    const holder = new THREE.Group();
    holder.name = `panel-group-${id}`;
    holder.position.set(spec.position[0], spec.position[1], spec.position[2]);
    holder.rotation.set(spec.rotation[0], spec.rotation[1], spec.rotation[2]);

    const geometry = new THREE.PlaneGeometry(spec.width, spec.height, spec.segmentsX, 1);
    disposableGeometries.push(geometry);

    const material = new THREE.MeshBasicMaterial({
      map: textures[id] ?? null,
      color: textures[id] ? 0xffffff : 0x162033,
      side: THREE.FrontSide,
      toneMapped: false,
    });
    disposableMaterials.push(material);

    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = `panel-${id}`;
    mesh.userData = { panelId: id };
    holder.add(mesh);
    panels[id] = mesh;
    interactiveMeshes.push(mesh);

    // Physical studio bezel backing & subtle cyan top rim (no dynamic lights)
    const bezelGeo = new THREE.PlaneGeometry(spec.width + 0.036, spec.height + 0.036, spec.segmentsX, 1);
    disposableGeometries.push(bezelGeo);
    const bezelMesh = new THREE.Mesh(bezelGeo, borderMaterial);
    bezelMesh.position.set(0, 0, -0.012);
    holder.add(bezelMesh);

    if (id === 'center') {
      const pos = geometry.getAttribute('position');
      centerUnitX = new Float32Array(pos.count);
      centerUnitY = new Float32Array(pos.count);
      for (let i = 0; i < pos.count; i += 1) {
        centerUnitX[i] = pos.getX(i);
        centerUnitY[i] = pos.getY(i);
      }
      const bPos = bezelGeo.getAttribute('position');
      centerBezelUnitX = new Float32Array(bPos.count);
      centerBezelUnitY = new Float32Array(bPos.count);
      for (let i = 0; i < bPos.count; i += 1) {
        centerBezelUnitX[i] = bPos.getX(i);
        centerBezelUnitY[i] = bPos.getY(i);
      }
      centerBezelGeo = bezelGeo;
    } else {
      const rimGeo = new THREE.PlaneGeometry(spec.width + 0.036, 0.009);
      disposableGeometries.push(rimGeo);
      const rim = new THREE.Mesh(rimGeo, accentMaterial);
      rim.position.set(0, spec.height / 2 + 0.016, -0.005);
      holder.add(rim);
    }

    rig.add(holder);
  }

  // Static studio floor plane with procedural radial grid
  const floorGeo = new THREE.PlaneGeometry(7.2, 5.4);
  const floorMat = new THREE.MeshBasicMaterial({
    map: floorTexture ?? null,
    color: floorTexture ? 0xffffff : 0x0e1522,
    toneMapped: false,
  });
  disposableGeometries.push(floorGeo);
  disposableMaterials.push(floorMat);
  const floorMesh = new THREE.Mesh(floorGeo, floorMat);
  floorMesh.name = 'studio-floor';
  floorMesh.rotation.x = -Math.PI / 2;
  floorMesh.position.set(0, -0.82, 0.05);
  rig.add(floorMesh);

  const applyCurvature = (curvatureStep: number): void => {
    if (centerUnitX === null || centerUnitY === null || centerBezelGeo === null || centerBezelUnitX === null || centerBezelUnitY === null) {
      return;
    }
    const clamped = clampStep(curvatureStep, 5);
    const base = transformFor(MIDDLE_STEP, MIDDLE_STEP, clamped);
    const centerSpec = COMMAND_CENTER_PANEL_SPECS.center;
    const centerTransform = {
      ...base,
      width: centerSpec.width,
      height: centerSpec.height,
      arc: base.arc * 0.58,
      radius: base.arc > 0 ? centerSpec.width / (base.arc * 0.58) : Number.POSITIVE_INFINITY,
    };

    const pos = panels.center.geometry.getAttribute('position');
    for (let i = 0; i < pos.count; i += 1) {
      const bent = bendPoint(centerUnitX[i], centerTransform);
      pos.setXYZ(i, bent.x, centerUnitY[i], bent.z);
    }
    pos.needsUpdate = true;
    panels.center.geometry.computeBoundingSphere();

    const bPos = centerBezelGeo.getAttribute('position');
    for (let i = 0; i < bPos.count; i += 1) {
      const bent = bendPoint(centerBezelUnitX[i], centerTransform);
      bPos.setXYZ(i, bent.x, centerBezelUnitY[i], bent.z);
    }
    bPos.needsUpdate = true;
    centerBezelGeo.computeBoundingSphere();
  };

  applyCurvature(MIDDLE_STEP);

  // A close view has one subject. A panel out of it takes no pointer, wherever the view is: nothing is under the
  // hand that the picture does not show. On the screen it goes out altogether — dimmed, it stood at the edge of the
  // picture, legible and cut in the middle of a word. In the headset it stays where it is for a head that turns,
  // dimmed. All of them come back with the overall view.
  const setFocus = (focused: PanelId | undefined, inHeadset: boolean): void => {
    interactiveMeshes.length = 0;
    for (const id of PANEL_IDS) {
      const inView = focused === undefined || focused === id;
      // The holder carries the panel with its frame and its rim.
      const holder = panels[id].parent;
      if (holder !== null) holder.visible = inView || inHeadset;
      panels[id].material.color.setScalar(inView ? 1 : 0.3);
      if (inView) interactiveMeshes.push(panels[id]);
    }
  };

  return {
    scene,
    rig,
    panels,
    interactiveMeshes,
    setFocus,
    applyCurvature,
    dispose: () => {
      for (const geo of disposableGeometries) geo.dispose();
      for (const mat of disposableMaterials) mat.dispose();
    },
  };
}

const ANCHOR_REGION_IDS: readonly string[] = [
  'left-device-ws-buchhaltung-04',
  'left-device-srv-db-replica-02',
  'right-qa-ctrl-alt-del',
  'right-qa-restart-service',
  'desk-key-KeyQ',
  'desk-monitor-2',
  'center-monitor-3',
];

export function createXrDesk(options: XrDeskOptions): XrDesk {
  const { canvas, desk, monitors = 4, onChange, onSelectDevice, onQuickAction } = options;
  const devices: readonly CommandCenterDevice[] =
    options.devices && options.devices.length > 0 ? options.devices : DEFAULT_DEVICES;

  let lines: readonly string[] = options.lines ?? [];
  let curvature = MIDDLE_STEP;
  let mode: XrMode = 'preview';
  let session: DeskSession = options.session ?? { status: 'offline', hasGateway: false, readOnly: false };
  let message = statusMessage(session);
  let preset: CameraPresetId = 'overview';
  let selectedDeviceId = devices[0].id;
  let deviceFilter: DeviceFilter = 'all';
  let monitorView: MonitorView = desk.state().monitor;
  let auditEntries: AuditEntry[] = [...INITIAL_AUDIT_ENTRIES];
  let auditSeq = auditEntries.length + 1;
  let typedPreview = '';
  let hoveredRegion: HitRegion | null = null;
  let pressedRegionId: string | null = null;
  let lastAction = 'Noch keine Aktion — wählen Sie ein Beispielgerät, einen Schnellbefehl oder eine 3D-Taste.';
  let cursorU = 0.52;
  let cursorV = 0.44;
  let remoteFrame: CanvasImageSource | null = null;
  let lastPaint: number | null = null;
  let dead = false;
  let recenterRequested = false;
  let pressTimer: ReturnType<typeof setTimeout> | null = null;

  const dirtyPanels: Record<PanelId, boolean> = {
    center: true,
    left: true,
    right: true,
    desk: true,
  };

  let hitAnchors: Record<string, { nx: number; ny: number }> = {};

  const activeDevice = (): CommandCenterDevice =>
    devices.find((d) => d.id === selectedDeviceId) ?? devices[0];

  // True while the pointer rests on one of the panels, with or without a control under it.
  let pointerOnPanel = false;

  // What became of an input, for the status line and the protocol.
  // A read-only account may look and choose what the room shows; nothing its hands do reaches a machine.
  const blocked = (what: string): boolean => {
    if (!session.readOnly) return false;
    const line = readerLine(what);
    lastAction = line;
    appendAudit(line, 'warn');
    options.onLine?.(line);
    return true;
  };

  // Over a panel that has no control under the pointer, the readout says so instead of asking for a move.
  const hoverLabelOf = (region: HitRegion | null): string | null =>
    region?.action.label ?? (pointerOnPanel ? 'Keine Taste, kein Befehl unter dem Zeiger' : null);

  const makeSnapshot = (): XrSceneState => {
    const dev = activeDevice();
    return {
      mode,
      message,
      curvature,
      preset,
      activeDeviceId: dev.id,
      activeDeviceHostname: dev.hostname,
      activeDeviceStatus: dev.status,
      monitorView,
      hoverLabel: hoverLabelOf(hoveredRegion),
      lastAction,
      hitAnchors,
    };
  };

  let snapshot = makeSnapshot();

  const publish = (): void => {
    snapshot = makeSnapshot();
    onChange?.(snapshot);
  };

  let renderer: THREE.WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: 'high-performance' });
  } catch {
    mode = 'no-webgl';
    message = 'Dieser Browser kann kein WebGL. Der 3D-Raum bleibt aus.';
    publish();
    return {
      state: () => snapshot,
      setLines: () => undefined,
      setSession: () => undefined,
      setCurvature: () => undefined,
      setPreset: () => undefined,
      setRemoteFrame: () => undefined,
      selectDevice: () => undefined,
      recenter: () => undefined,
      enterImmersive: async () => undefined,
      dispose: () => undefined,
    };
  }

  // The offscreen pictures of the panels, made once. A panel is painted again only when what it shows has changed.
  const { contexts, textures } = createPanelCanvases(
    window.devicePixelRatio,
    Math.min(4, renderer.capabilities.getMaxAnisotropy()),
  );

  const floorCanvas = document.createElement('canvas');
  floorCanvas.width = 768;
  floorCanvas.height = 576;
  const floorCtx = floorCanvas.getContext('2d');
  if (floorCtx !== null) paintStudioFloor(floorCtx, floorCanvas.width, floorCanvas.height);
  const floorTexture = new THREE.CanvasTexture(floorCanvas);
  floorTexture.colorSpace = THREE.SRGBColorSpace;

  const built = buildCommandCenterRig(textures, floorTexture);
  const { scene, rig, panels, interactiveMeshes } = built;

  const camera = new THREE.PerspectiveCamera(48, 16 / 10, 0.05, 30);

  // Pre-allocated vectors, matrices, raycaster & intersection buffer (ZERO per-frame allocations!)
  const camCurrentPos = new THREE.Vector3(...CAMERA_PRESETS[0].position);
  const camGoalPos = new THREE.Vector3(...CAMERA_PRESETS[0].position);
  const camCurrentTarget = new THREE.Vector3(...CAMERA_PRESETS[0].target);
  const camGoalTarget = new THREE.Vector3(...CAMERA_PRESETS[0].target);
  const viewDirection = new THREE.Vector3();
  const raycaster = new THREE.Raycaster();
  const pointerNdc = new THREE.Vector2();
  const tempMatrix = new THREE.Matrix4();
  const tempOrigin = new THREE.Vector3();
  const tempDir = new THREE.Vector3();
  const tempPoint = new THREE.Vector3();
  const tempNormal = new THREE.Vector3();
  const intersections: THREE.Intersection[] = [];

  // 3D pointer cursor dot on hovered panel
  const cursorGeo = new THREE.CircleGeometry(0.013, 18);
  const cursorMat = new THREE.MeshBasicMaterial({
    color: DARK_STUDIO.accent,
    side: THREE.DoubleSide,
    depthTest: false,
    toneMapped: false,
  });
  const cursorDot = new THREE.Mesh(cursorGeo, cursorMat);
  cursorDot.visible = false;
  cursorDot.renderOrder = 10;
  scene.add(cursorDot);

  // WebXR controller laser beams (2 controllers, pre-allocated line geometries)
  const laserGeo = new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(0, 0, -2.5),
  ]);
  const laserMat = new THREE.LineBasicMaterial({ color: DARK_STUDIO.accent });
  const controllers = [renderer.xr.getController(0), renderer.xr.getController(1)];
  const laserLines: THREE.Line[] = [];
  for (const controller of controllers) {
    const line = new THREE.Line(laserGeo, laserMat);
    line.visible = false;
    controller.add(line);
    scene.add(controller);
    laserLines.push(line);
  }

  camera.position.copy(camCurrentPos);
  camera.lookAt(camCurrentTarget);

  const buildModel = (): CommandCenterRenderModel => {
    const deskState = desk.state();
    return {
      devices,
      selectedDeviceId,
      deviceFilter,
      monitor: deskState.monitor,
      monitorView,
      monitors,
      modifiers: deskState.modifiers,
      auditEntries,
      protocolLines: lines,
      typedPreview,
      hoveredRegionId: hoveredRegion?.id ?? null,
      pressedRegionId,
      cursorU,
      cursorV,
      curvature,
      distance: deskState.distance,
      size: deskState.size,
      disconnected: session.status !== 'online',
      readOnly: session.readOnly,
      sessionNote: sessionNote(session),
      remoteFrame,
    };
  };

  let currentRegions: PanelRegions = buildAllRegions(buildModel());

  const markDirty = (...ids: PanelId[]): void => {
    for (const id of ids) dirtyPanels[id] = true;
  };

  const markAllDirty = (): void => {
    dirtyPanels.center = true;
    dirtyPanels.left = true;
    dirtyPanels.right = true;
    dirtyPanels.desk = true;
  };

  const paintDirtyPanels = (force = false): void => {
    const now = performance.now();
    if (!force && !mayPaint(now, lastPaint)) return;
    if (!dirtyPanels.center && !dirtyPanels.left && !dirtyPanels.right && !dirtyPanels.desk) return;

    const model = buildModel();
    currentRegions = buildAllRegions(model);

    if (dirtyPanels.center && contexts.center !== null) {
      paintCenterPanel(contexts.center, model, currentRegions.center);
      textures.center.needsUpdate = true;
      dirtyPanels.center = false;
    }
    if (dirtyPanels.left && contexts.left !== null) {
      paintLeftPanel(contexts.left, model, currentRegions.left);
      textures.left.needsUpdate = true;
      dirtyPanels.left = false;
    }
    if (dirtyPanels.right && contexts.right !== null) {
      paintRightPanel(contexts.right, model, currentRegions.right);
      textures.right.needsUpdate = true;
      dirtyPanels.right = false;
    }
    if (dirtyPanels.desk && contexts.desk !== null) {
      paintDeskPanel(contexts.desk, model, currentRegions.desk);
      textures.desk.needsUpdate = true;
      dirtyPanels.desk = false;
    }
    lastPaint = now;
  };

  const appendAudit = (actionText: string, level: AuditEntry['level'] = 'ok'): void => {
    const dev = activeDevice();
    auditSeq += 1;
    auditEntries = [
      ...auditEntries,
      {
        id: `aud-${auditSeq}`,
        timestamp: formatAuditTime(),
        deviceId: dev.id,
        action: actionText,
        hash: auditHashFor(auditSeq, dev.id, actionText),
        level,
      },
    ].slice(-24);
    markDirty('right', 'center');
  };

  const flashPressed = (regionId: string, panel: PanelId): void => {
    pressedRegionId = regionId;
    markDirty(panel);
    if (pressTimer !== null) clearTimeout(pressTimer);
    pressTimer = setTimeout(() => {
      if (dead) return;
      pressedRegionId = null;
      markDirty(panel);
    }, 170);
  };

  const computeHitAnchors = (): void => {
    const next: Record<string, { nx: number; ny: number }> = {};
    camera.updateMatrixWorld();
    rig.updateMatrixWorld(true);
    const all = [
      ...currentRegions.left,
      ...currentRegions.right,
      ...currentRegions.desk,
      ...currentRegions.center,
    ];
    for (const id of ANCHOR_REGION_IDS) {
      const region = all.find((entry) => entry.id === id);
      if (region === undefined) continue;
      const spec = COMMAND_CENTER_PANEL_SPECS[region.panel];
      const tex = PANEL_TEX[region.panel];
      const u = (region.x + region.w / 2) / tex.width;
      const v = 1 - (region.y + region.h / 2) / tex.height;
      const localX = (u - 0.5) * spec.width;
      const localY = (v - 0.5) * spec.height;
      let localZ = 0;
      if (region.panel === 'center') {
        const base = transformFor(MIDDLE_STEP, MIDDLE_STEP, clampStep(curvature, 5));
        const arc = base.arc * 0.58;
        const bent = bendPoint(localX, {
          ...base,
          width: spec.width,
          height: spec.height,
          arc,
          radius: arc > 0 ? spec.width / arc : Number.POSITIVE_INFINITY,
        });
        localZ = bent.z;
      }
      tempPoint.set(localX, localY, localZ);
      panels[region.panel].localToWorld(tempPoint);
      tempPoint.project(camera);
      if (tempPoint.z >= -1 && tempPoint.z <= 1) {
        next[id] = {
          nx: Math.round(((tempPoint.x + 1) / 2) * 10000) / 10000,
          ny: Math.round(((1 - tempPoint.y) / 2) * 10000) / 10000,
        };
      }
    }
    hitAnchors = next;
  };

  const activateHit = (region: HitRegion, uvX: number, uvY: number): void => {
    const { action } = region;
    flashPressed(region.id, region.panel);

    switch (action.kind) {
      case 'select-device': {
        const target = devices.find((d) => d.id === action.deviceId);
        if (target === undefined) return;
        selectedDeviceId = target.id;
        // Only the sample device on display changes; the session keeps its target.
        lastAction = `Beispielgerät angezeigt: ${target.hostname} · Sitzung unverändert`;
        appendAudit(`Beispiel: ${target.hostname}`, target.status === 'alarm' || target.status === 'warn' ? 'warn' : 'ok');
        markAllDirty();
        onSelectDevice?.(target);
        publish();
        break;
      }
      case 'set-filter': {
        deviceFilter = action.filter;
        lastAction = `Gerätefilter gesetzt: ${action.label.replace('Filter: ', '')}`;
        markDirty('left');
        paintDirtyPanels(true);
        computeHitAnchors();
        publish();
        break;
      }
      case 'select-monitor': {
        // Choosing what the room shows is looking; the switch of the far screen is an input.
        const switchBlocked = action.monitor !== 'all' && blocked(`Monitorwechsel zu Monitor ${action.monitor}`);
        monitorView = action.monitor;
        if (action.monitor !== 'all' && !switchBlocked) {
          desk.selectMonitor(action.monitor);
          lastAction = `Monitor ${action.monitor} gewählt — ${inputOutcome(session)}`;
          appendAudit(`Monitor ${action.monitor} gewählt`, 'info');
        } else if (action.monitor === 'all') {
          lastAction = 'Panorama-Ansicht: alle 4 Monitore';
          appendAudit('Quad-Ansicht (alle 4)', 'info');
        }
        markDirty('center', 'desk', 'right');
        publish();
        break;
      }
      case 'quick-action': {
        const dev = activeDevice();
        const chord = action.action === 'ctrl-alt-del' ? 'Strg+Alt+Entf' : action.action === 'lock' ? 'Win+L' : null;
        if (chord !== null) {
          // The chord goes through the desk to the transport; the room only says what became of it on the line.
          if (!blocked(chord)) {
            desk.pressChord(CHORDS[action.action === 'lock' ? 3 : 0]);
            lastAction = `${chord} — ${inputOutcome(session)}`;
            appendAudit(`${chord}: ${inputOutcome(session)}`, session.status === 'online' ? 'ok' : 'warn');
          }
        } else if (action.action === 'restart-service') {
          // No command exists for this: the view says so instead of reporting a restart that never ran.
          lastAction = `Dienst-Neustart nicht ausgeführt: kein Neustart-Befehl für ${dev.hostname} hinterlegt`;
          appendAudit(`Neustart nicht ausgeführt (${dev.activeService})`, 'warn');
        } else if (action.action === 'disconnect') {
          const lineUp = session.status !== 'offline';
          lastAction = lineUp ? 'Sitzung getrennt' : 'Nichts zu trennen: keine Sitzung verbunden';
          appendAudit(lastAction, lineUp ? 'warn' : 'info');
        }
        markDirty('right', 'center');
        onQuickAction?.(action.action, dev);
        publish();
        break;
      }
      case 'press-key': {
        if (blocked('Tastatureingabe')) break;
        const mods = desk.state().modifiers;
        const typed = action.key.code === 'Enter'
          ? '↵'
          : action.key.code === 'Space'
            ? ' '
            : charFor(action.key, mods.includes('shift'), mods.includes('altGr'));
        desk.pressKey(action.key);
        // Enter sends the line off and takes the whole preview with it; Backspace takes the last character. Tab and
        // the arrows go out as their keys and leave the preview, which knows no cursor, as it is.
        if (action.key.code === 'Enter') {
          typedPreview = '';
        } else if (action.key.code === 'Backspace') {
          typedPreview = typedPreview.slice(0, -1);
        } else if (typed.length === 1) {
          typedPreview = `${typedPreview}${typed}`.slice(-48);
        }
        const key = action.key.code === 'Space' ? 'Leertaste' : `Taste „${typed}“`;
        lastAction = `3D-Tastatur: ${key} — ${inputOutcome(session)}`;
        appendAudit(`Taste „${typed === ' ' ? 'Leer' : typed}“`, 'info');
        markDirty('desk', 'center', 'right');
        publish();
        break;
      }
      case 'toggle-modifier': {
        if (blocked(`3D-Tastatur: ${action.label}`)) break;
        desk.toggleModifier(action.modifier);
        lastAction = `3D-Tastatur: ${action.label} — ${inputOutcome(session)}`;
        markDirty('desk', 'center');
        publish();
        break;
      }
      case 'trackpad-button': {
        if (blocked(`3D-Tastfeld: ${action.label.replace(PAD_PREFIX, '')}`)) break;
        if (action.button === 'left' || action.button === 'right') {
          desk.pressButton(action.button, true);
          desk.pressButton(action.button, false);
        } else {
          desk.scroll(action.button === 'scroll-up' ? 3 : -3);
        }
        lastAction = `3D-Tastfeld: ${action.label.replace(PAD_PREFIX, '')} — ${inputOutcome(session)}`;
        markDirty('desk', 'center');
        publish();
        break;
      }
      case 'trackpad-surface': {
        if (blocked('3D-Tastfeld: Zeiger')) break;
        const tex = PANEL_TEX.desk;
        const px = uvX * tex.width;
        const py = (1 - uvY) * tex.height;
        const nextU = Math.max(0, Math.min(1, (px - region.x) / region.w));
        const nextV = Math.max(0, Math.min(1, (py - region.y) / region.h));
        const dx = Math.round((nextU - cursorU) * 160);
        const dy = Math.round((nextV - cursorV) * 100);
        cursorU = nextU;
        cursorV = nextV;
        const pointer = `3D-Tastfeld: Zeiger (${Math.round(cursorU * 100)}%, ${Math.round(cursorV * 100)}%)`;
        if (dx !== 0 || dy !== 0) {
          desk.moveMouse(dx, dy);
          lastAction = `${pointer} — ${inputOutcome(session)}`;
        } else {
          lastAction = pointer;
        }
        markDirty('desk', 'center');
        publish();
        break;
      }
    }
  };

  // Casts the pre-allocated raycaster against the 4 panel meshes without heap allocations.
  const castPanels = (): { region: HitRegion | null; hit: THREE.Intersection | null; panelId: PanelId | null } => {
    intersections.length = 0;
    raycaster.intersectObjects(interactiveMeshes, false, intersections);
    if (intersections.length === 0) {
      cursorDot.visible = false;
      pointerOnPanel = false;
      return { region: null, hit: null, panelId: null };
    }
    const hit = intersections[0];
    const panelId = (hit.object.userData as { panelId?: PanelId }).panelId ?? null;
    if (panelId === null || hit.uv === undefined) {
      cursorDot.visible = false;
      pointerOnPanel = false;
      return { region: null, hit: null, panelId: null };
    }

    // Position 3D cursor dot slightly in front of panel surface along panel normal
    cursorDot.visible = true;
    pointerOnPanel = true;
    cursorDot.position.copy(hit.point);
    tempNormal.set(0, 0, 1).transformDirection(hit.object.matrixWorld);
    cursorDot.position.addScaledVector(tempNormal, 0.008);
    cursorDot.quaternion.copy(hit.object.quaternion);

    const region = hitTestPanel(panelId, hit.uv.x, hit.uv.y, currentRegions[panelId]);
    return { region, hit, panelId };
  };

  const setHovered = (next: HitRegion | null): void => {
    const prevId = hoveredRegion?.id ?? null;
    const nextId = next?.id ?? null;
    // The readout also changes where the pointer comes onto a panel without a control or leaves the panels:
    // the region is the same then, its label is not.
    if (prevId === nextId && snapshot.hoverLabel === hoverLabelOf(next)) return;
    if (hoveredRegion !== null) markDirty(hoveredRegion.panel);
    hoveredRegion = next;
    if (hoveredRegion !== null) markDirty(hoveredRegion.panel);
    canvas.dataset.hover = hoveredRegion !== null ? 'true' : 'false';
    publish();
  };

  // Desktop mouse orbit + raycast state
  let draggingOrbit = false;
  let draggingTrackpad = false;
  let lastPointerX = 0;
  let lastPointerY = 0;
  let orbitYaw = 0;
  let orbitPitch = 0;
  let orbitZoom = 0;

  const updatePointerNdc = (event: PointerEvent): void => {
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    pointerNdc.set(
      ((event.clientX - rect.left) / rect.width) * 2 - 1,
      -(((event.clientY - rect.top) / rect.height) * 2 - 1),
    );
  };

  const applyPresetGoals = (nextPreset: CameraPresetId): void => {
    const spec = CAMERA_PRESETS.find((p) => p.id === nextPreset) ?? CAMERA_PRESETS[0];
    orbitYaw = 0;
    orbitPitch = 0;
    orbitZoom = 0;
    camGoalPos.set(spec.position[0], spec.position[1], spec.position[2]);
    camGoalTarget.set(spec.target[0], spec.target[1], spec.target[2]);
  };

  const onPointerMove = (event: PointerEvent): void => {
    if (dead || mode === 'immersive') return;
    updatePointerNdc(event);
    raycaster.setFromCamera(pointerNdc, camera);
    const { region, hit } = castPanels();

    if (draggingTrackpad && region?.action.kind === 'trackpad-surface' && hit?.uv !== undefined) {
      activateHit(region, hit.uv.x, hit.uv.y);
      return;
    }

    if (draggingOrbit) {
      const dx = event.clientX - lastPointerX;
      const dy = event.clientY - lastPointerY;
      lastPointerX = event.clientX;
      lastPointerY = event.clientY;
      orbitYaw = Math.max(-0.55, Math.min(0.55, orbitYaw - dx * 0.0032));
      orbitPitch = Math.max(-0.28, Math.min(0.32, orbitPitch + dy * 0.0026));
      const base = CAMERA_PRESETS.find((p) => p.id === preset) ?? CAMERA_PRESETS[0];
      const radius = Math.max(0.75, base.position[2] + orbitZoom);
      camGoalPos.set(
        base.position[0] + Math.sin(orbitYaw) * radius,
        base.position[1] + orbitPitch * 0.9,
        base.target[2] + Math.cos(orbitYaw) * (radius - base.target[2]),
      );
      return;
    }

    setHovered(region);
  };

  const onPointerDown = (event: PointerEvent): void => {
    if (dead || mode === 'immersive') return;
    updatePointerNdc(event);
    raycaster.setFromCamera(pointerNdc, camera);
    const { region, hit } = castPanels();

    if (event.button === 0 && region !== null && hit?.uv !== undefined) {
      setHovered(region);
      activateHit(region, hit.uv.x, hit.uv.y);
      if (region.action.kind === 'trackpad-surface') {
        draggingTrackpad = true;
      }
      return;
    }

    draggingOrbit = true;
    lastPointerX = event.clientX;
    lastPointerY = event.clientY;
  };

  const onPointerUp = (): void => {
    draggingOrbit = false;
    draggingTrackpad = false;
  };

  const onPointerLeave = (): void => {
    draggingOrbit = false;
    draggingTrackpad = false;
    cursorDot.visible = false;
    pointerOnPanel = false;
    setHovered(null);
  };

  const onWheel = (event: WheelEvent): void => {
    if (dead || mode === 'immersive') return;
    event.preventDefault();
    orbitZoom = Math.max(-0.55, Math.min(0.65, orbitZoom + Math.sign(event.deltaY) * 0.1));
    const base = CAMERA_PRESETS.find((p) => p.id === preset) ?? CAMERA_PRESETS[0];
    camGoalPos.z = Math.max(0.62, base.position[2] + orbitZoom);
  };

  canvas.addEventListener('pointermove', onPointerMove);
  canvas.addEventListener('pointerdown', onPointerDown);
  canvas.addEventListener('pointerup', onPointerUp);
  canvas.addEventListener('pointerleave', onPointerLeave);
  canvas.addEventListener('wheel', onWheel, { passive: false });

  // WebXR controller select handlers
  const handleXrSelect = (controllerIndex: number): void => {
    if (dead || mode !== 'immersive') return;
    const ctrl = controllers[controllerIndex];
    tempMatrix.identity().extractRotation(ctrl.matrixWorld);
    tempOrigin.setFromMatrixPosition(ctrl.matrixWorld);
    tempDir.set(0, 0, -1).applyMatrix4(tempMatrix);
    raycaster.set(tempOrigin, tempDir);
    const { region, hit } = castPanels();
    if (region !== null && hit?.uv !== undefined) {
      activateHit(region, hit.uv.x, hit.uv.y);
    }
  };

  const onXrSelect0 = (): void => handleXrSelect(0);
  const onXrSelect1 = (): void => handleXrSelect(1);
  controllers[0].addEventListener('selectstart', onXrSelect0);
  controllers[1].addEventListener('selectstart', onXrSelect1);

  const BASE_FOV_DEG = 48;
  const BASE_HORIZ_TAN = Math.tan((BASE_FOV_DEG * Math.PI) / 360) * (16 / 9);

  const resize = (): void => {
    const width = Math.max(1, canvas.clientWidth || canvas.width);
    const height = Math.max(1, canvas.clientHeight || canvas.height);
    const aspect = width / height;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height, false);
    camera.aspect = aspect;
    // Keep all 4 wings uncropped on narrower mobile/tablet aspect ratios by preserving horizontal framing.
    camera.fov = aspect < 1.65
      ? Math.min(68, (2 * Math.atan(BASE_HORIZ_TAN / Math.max(0.95, aspect)) * 180) / Math.PI)
      : BASE_FOV_DEG;
    camera.updateProjectionMatrix();
    computeHitAnchors();
  };

  const placeInFrontOfViewer = (): void => {
    const xrCamera = renderer.xr.getCamera();
    if (xrCamera === null) return;
    xrCamera.getWorldDirection(viewDirection);
    const distance = 1.15;
    const yaw = Math.atan2(-viewDirection.x, -viewDirection.z);
    rig.position.set(viewDirection.x * distance, 0, viewDirection.z * distance);
    rig.rotation.set(0, yaw, 0);
  };

  let lastAnchorPublish = 0;

  // Main animation loop: ZERO heap allocations, <= 8 Hz CanvasTexture redraws.
  renderer.setAnimationLoop(() => {
    if (dead) return;
    if (recenterRequested) {
      recenterRequested = false;
      placeInFrontOfViewer();
    }

    if (mode !== 'immersive') {
      const movedPos = camCurrentPos.distanceToSquared(camGoalPos) > 0.00001;
      const movedTarget = camCurrentTarget.distanceToSquared(camGoalTarget) > 0.00001;
      if (movedPos || movedTarget) {
        camCurrentPos.lerp(camGoalPos, cameraStep());
        camCurrentTarget.lerp(camGoalTarget, cameraStep());
        camera.position.copy(camCurrentPos);
        camera.lookAt(camCurrentTarget);
        const now = performance.now();
        if (now - lastAnchorPublish > 180) {
          lastAnchorPublish = now;
          computeHitAnchors();
        }
      }
    } else {
      // Live WebXR hover raycast from primary controller
      tempMatrix.identity().extractRotation(controllers[0].matrixWorld);
      tempOrigin.setFromMatrixPosition(controllers[0].matrixWorld);
      tempDir.set(0, 0, -1).applyMatrix4(tempMatrix);
      raycaster.set(tempOrigin, tempDir);
      const { region } = castPanels();
      setHovered(region);
    }

    paintDirtyPanels(false);
    renderer.render(scene, camera);
  });

  const observer = new ResizeObserver(() => {
    resize();
    publish();
  });
  observer.observe(canvas);
  resize();
  paintDirtyPanels(true);
  computeHitAnchors();
  renderer.render(scene, camera);

  const unsubscribe = desk.subscribe(() => {
    const nextState = desk.state();
    if (monitorView !== 'all') monitorView = nextState.monitor;
    markAllDirty();
    publish();
  });

  publish();

  // A close view has one subject; in the headset the other panels stay where they are for a head that turns.
  const setFocus = (nextPreset: CameraPresetId): void => {
    built.setFocus(FOCUS_PANEL[nextPreset], mode === 'immersive');
  };

  return {
    state: () => snapshot,

    setLines: (next: readonly string[]) => {
      lines = next;
      markDirty('center', 'right');
    },

    setSession: (next: DeskSession) => {
      if (next.status === session.status && next.hasGateway === session.hasGateway && next.readOnly === session.readOnly) {
        return;
      }
      session = next;
      if (mode === 'preview') message = statusMessage(session);
      markAllDirty();
      publish();
    },

    setCurvature: (value: number) => {
      curvature = clampStep(value, 5);
      built.applyCurvature(curvature);
      markDirty('center');
      computeHitAnchors();
      publish();
    },

    setPreset: (nextPreset: CameraPresetId) => {
      preset = nextPreset;
      applyPresetGoals(nextPreset);
      setFocus(nextPreset);
      // Snap cleanly if close or update anchors immediately for responsive UX
      camCurrentPos.copy(camGoalPos);
      camCurrentTarget.copy(camGoalTarget);
      camera.position.copy(camCurrentPos);
      camera.lookAt(camCurrentTarget);
      computeHitAnchors();
      lastAction = `Kamera-Ansicht: ${CAMERA_PRESETS.find((p) => p.id === nextPreset)?.label ?? nextPreset}`;
      publish();
    },

    setRemoteFrame: (frame: CanvasImageSource | null) => {
      remoteFrame = frame;
      markDirty('center');
    },

    selectDevice: (deviceId: string) => {
      const dev = devices.find((d) => d.id === deviceId);
      if (dev === undefined) return;
      selectedDeviceId = dev.id;
      appendAudit(`Ziel: ${dev.hostname}`, 'ok');
      markAllDirty();
      publish();
    },

    recenter: () => {
      desk.recenter();
      curvature = MIDDLE_STEP;
      preset = 'overview';
      rig.position.set(0, 0, 0);
      rig.rotation.set(0, 0, 0);
      built.applyCurvature(curvature);
      applyPresetGoals('overview');
      setFocus('overview');
      camCurrentPos.copy(camGoalPos);
      camCurrentTarget.copy(camGoalTarget);
      camera.position.copy(camCurrentPos);
      camera.lookAt(camCurrentTarget);
      recenterRequested = mode === 'immersive';
      markAllDirty();
      computeHitAnchors();
      lastAction = 'Ansicht zurückgesetzt: Gesamtansicht, Krümmung 3';
      publish();
    },

    enterImmersive: async () => {
      if (dead) return;
      const answer = await requestHeadset();
      if ('message' in answer) {
        mode = 'no-xr';
        message = answer.message;
        publish();
        return;
      }
      const headset = answer.session;
      // The page may have gone while the browser waited for its answer: a session it granted is ended, not left open.
      if (dead) {
        void headset.end();
        return;
      }
      renderer.xr.enabled = true;
      for (const line of laserLines) line.visible = true;
      await renderer.xr.setSession(headset);
      mode = 'immersive';
      setFocus('overview');
      message = '3D-Raum im Headset aktiv (Controller-Zeiger bereit).';
      recenterRequested = true;
      headset.addEventListener('end', () => {
        mode = 'preview';
        message = statusMessage(session);
        for (const line of laserLines) line.visible = false;
        rig.position.set(0, 0, 0);
        rig.rotation.set(0, 0, 0);
        applyPresetGoals('overview');
        setFocus('overview');
        publish();
      });
      publish();
    },

    dispose: () => {
      dead = true;
      if (pressTimer !== null) clearTimeout(pressTimer);
      renderer.setAnimationLoop(null);
      observer.disconnect();
      unsubscribe();
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointerup', onPointerUp);
      canvas.removeEventListener('pointerleave', onPointerLeave);
      canvas.removeEventListener('wheel', onWheel);
      controllers[0].removeEventListener('selectstart', onXrSelect0);
      controllers[1].removeEventListener('selectstart', onXrSelect1);
      built.dispose();
      cursorGeo.dispose();
      cursorMat.dispose();
      laserGeo.dispose();
      laserMat.dispose();
      floorTexture.dispose();
      for (const id of PANEL_IDS) textures[id].dispose();
      renderer.dispose();
    },
  };
}
