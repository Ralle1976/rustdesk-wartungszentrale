import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { PANEL_TEX, buildAllRegions, hitTestPanel } from './commandCenterPanels';
import {
  CAMERA_PRESETS,
  DEFAULT_DEVICES,
  auditHashFor,
  countAlerts,
  filterDevices,
  type HitRegion,
  type PanelId,
} from './commandCenterState';
import { sampleModel } from './commandCenterTestKit';
import { ControlDesk } from './desk';
import { TEXTURE_HZ, TEXTURE_INTERVAL_MS, mayPaint } from './xrDeskTexture';
import { COMMAND_CENTER_PANEL_SPECS, buildCommandCenterRig, createXrDesk } from './xrDeskScene';

// Helper that computes the exact world-space center of a HitRegion on one of the 4 3D panels
// and casts a real THREE.Raycaster ray from the overview camera to verify 3D picking end-to-end.
function raycastRegion(
  rig: ReturnType<typeof buildCommandCenterRig>,
  region: HitRegion,
  allRegions: Record<PanelId, HitRegion[]>,
): HitRegion | null {
  const spec = COMMAND_CENTER_PANEL_SPECS[region.panel];
  const tex = PANEL_TEX[region.panel];
  const u = (region.x + region.w / 2) / tex.width;
  const v = 1 - (region.y + region.h / 2) / tex.height;
  const localX = (u - 0.5) * spec.width;
  const localY = (v - 0.5) * spec.height;

  rig.rig.updateMatrixWorld(true);
  const mesh = rig.panels[region.panel];
  const worldTarget = new THREE.Vector3(localX, localY, 0);
  mesh.localToWorld(worldTarget);

  const origin = new THREE.Vector3(...CAMERA_PRESETS[0].position);
  const direction = worldTarget.clone().sub(origin).normalize();
  const raycaster = new THREE.Raycaster(origin, direction);
  const hits = raycaster.intersectObjects(rig.interactiveMeshes, false);
  if (hits.length === 0 || hits[0].uv === undefined) return null;
  const panelId = (hits[0].object.userData as { panelId: PanelId }).panelId;
  return hitTestPanel(panelId, hits[0].uv.x, hits[0].uv.y, allRegions[panelId]);
}

describe('xrDeskScene', () => {
  it('builds all 4 angled panels with exact studio geometry and zero dynamic lights', () => {
    const rig = buildCommandCenterRig();
    expect(rig.interactiveMeshes).toHaveLength(4);
    expect(Object.keys(rig.panels).sort()).toEqual(['center', 'desk', 'left', 'right']);

    const leftDeg = Math.round((rig.panels.left.parent!.rotation.y * 180) / Math.PI);
    const rightDeg = Math.round((rig.panels.right.parent!.rotation.y * 180) / Math.PI);
    const deskDeg = Math.round((rig.panels.desk.parent!.rotation.x * 180) / Math.PI);
    expect(leftDeg).toBe(32);
    expect(rightDeg).toBe(-32);
    expect(deskDeg).toBe(-24);

    let lightCount = 0;
    let shadowCasters = 0;
    rig.scene.traverse((obj) => {
      if (obj instanceof THREE.PointLight || obj instanceof THREE.SpotLight || obj instanceof THREE.DirectionalLight) {
        lightCount += 1;
      }
      if (obj.castShadow) shadowCasters += 1;
    });
    expect(lightCount).toBe(0);
    expect(shadowCasters).toBe(0);

    rig.dispose();
  });

  it('gives a panel out of a close view no pointer, and shows only the subject of the view on the screen', () => {
    const rig = buildCommandCenterRig();
    const holderOf = (id: PanelId) => rig.panels[id].parent!;
    const tone = (id: PanelId) => rig.panels[id].material.color.r;
    const others = ['center', 'left', 'desk'] as const;

    // On the screen: the right panel is the subject, the others are out of the picture and out of reach.
    rig.setFocus('right', false);
    expect(rig.interactiveMeshes).toEqual([rig.panels.right]);
    expect(holderOf('right').visible).toBe(true);
    for (const id of others) expect(holderOf(id).visible).toBe(false);

    // In the headset the others stay where they are for a head that turns, dimmed, and still take no pointer.
    rig.setFocus('right', true);
    expect(rig.interactiveMeshes).toEqual([rig.panels.right]);
    for (const id of others) {
      expect(holderOf(id).visible).toBe(true);
      expect(tone(id)).toBeCloseTo(0.3);
    }
    expect(tone('right')).toBe(1);

    // The overall view brings all four back, lit and within reach.
    rig.setFocus(undefined, false);
    expect(rig.interactiveMeshes).toHaveLength(4);
    for (const id of [...others, 'right'] as const) {
      expect(holderOf(id).visible).toBe(true);
      expect(tone(id)).toBe(1);
    }

    rig.dispose();
  });

  it('curves the center panoramic panel from flat (step 1) to curved (step 5)', () => {
    const rig = buildCommandCenterRig();
    const pos = rig.panels.center.geometry.getAttribute('position');

    rig.applyCurvature(1);
    const flatEdgeZ = Math.abs(pos.getZ(0));
    expect(flatEdgeZ).toBeLessThan(0.0001);

    rig.applyCurvature(5);
    const curvedEdgeZ = pos.getZ(0);
    expect(curvedEdgeZ).toBeGreaterThan(0.08);

    rig.dispose();
  });

  it('raycasts and hits devices, quick actions, monitor tabs, QWERTZ keys, and trackpad across all 4 3D panels', () => {
    const rig = buildCommandCenterRig();
    // Use flat center curvature=1 so local z=0 aligns identically with curved vertices
    rig.applyCurvature(1);
    const regions = buildAllRegions(sampleModel());

    // 1. Center panel: Monitor 3 tab
    const monitor3 = regions.center.find((r) => r.id === 'center-monitor-3')!;
    const hitCenter = raycastRegion(rig, monitor3, regions);
    expect(hitCenter?.action).toEqual({ kind: 'select-monitor', monitor: 3, label: 'Monitor 3' });

    // 2. Left wing (-32 deg): click device ws-buchhaltung-04
    const deviceCard = regions.left.find((r) => r.id === 'left-device-ws-buchhaltung-04')!;
    const hitLeft = raycastRegion(rig, deviceCard, regions);
    expect(hitLeft?.action).toEqual({
      kind: 'select-device',
      deviceId: 'ws-buchhaltung-04',
      label: 'Gerät: ws-buchhaltung-04',
    });

    // 3. Right wing (+32 deg): click Quick-Action Strg+Alt+Entf & Dienst neu starten
    const qaCad = regions.right.find((r) => r.id === 'right-qa-ctrl-alt-del')!;
    const hitRightCad = raycastRegion(rig, qaCad, regions);
    expect(hitRightCad?.action).toEqual({
      kind: 'quick-action',
      action: 'ctrl-alt-del',
      label: 'Befehl: Strg+Alt+Entf',
    });

    const qaRestart = regions.right.find((r) => r.id === 'right-qa-restart-service')!;
    const hitRightRestart = raycastRegion(rig, qaRestart, regions);
    expect(hitRightRestart?.action).toEqual({
      kind: 'quick-action',
      action: 'restart-service',
      label: 'Befehl: Dienst neu starten',
    });

    // 4. Lower tilted desk (-24 deg): click QWERTZ key ü, modifier Strg, and trackpad
    const keyUe = regions.desk.find((r) => r.id === 'desk-key-BracketLeft')!;
    const hitKey = raycastRegion(rig, keyUe, regions);
    expect(hitKey?.action.kind).toBe('press-key');
    if (hitKey?.action.kind === 'press-key') {
      expect(hitKey.action.key.base).toBe('ü');
    }

    const modCtrl = regions.desk.find((r) => r.id === 'desk-mod-ctrl')!;
    const hitMod = raycastRegion(rig, modCtrl, regions);
    expect(hitMod?.action).toEqual({ kind: 'toggle-modifier', modifier: 'ctrl', label: 'Umschalter: Strg' });

    const trackpad = regions.desk.find((r) => r.id === 'desk-trackpad-surface')!;
    const hitPad = raycastRegion(rig, trackpad, regions);
    expect(hitPad?.action.kind).toBe('trackpad-surface');

    rig.dispose();
  });

  it('enforces <= 8 Hz CanvasTexture redraw throttling', () => {
    expect(TEXTURE_HZ).toBeLessThanOrEqual(8);
    expect(TEXTURE_INTERVAL_MS).toBeGreaterThanOrEqual(125);
    let last: number | null = null;
    let count = 0;
    for (let ms = 0; ms < 1000; ms += 16) {
      if (mayPaint(ms, last)) {
        last = ms;
        count += 1;
      }
    }
    expect(count).toBeLessThanOrEqual(8);
  });

  it('filters devices, counts alarms, and generates deterministic audit hashes', () => {
    expect(filterDevices(DEFAULT_DEVICES, 'all').length).toBe(DEFAULT_DEVICES.length);
    expect(filterDevices(DEFAULT_DEVICES, 'online').every((d) => d.status === 'online')).toBe(true);
    expect(filterDevices(DEFAULT_DEVICES, 'alert').every((d) => d.status === 'warn' || d.status === 'alarm')).toBe(true);
    expect(filterDevices(DEFAULT_DEVICES, 'offline').every((d) => d.status === 'offline')).toBe(true);
    expect(countAlerts(DEFAULT_DEVICES)).toBeGreaterThan(0);

    const h1 = auditHashFor(7, 'srv-prod-01', 'Strg+Alt+Entf');
    const h2 = auditHashFor(7, 'srv-prod-01', 'Strg+Alt+Entf');
    const h3 = auditHashFor(8, 'srv-prod-01', 'Strg+Alt+Entf');
    expect(h1).toMatch(/^#[0-9a-f]{6}$/);
    expect(h1).toBe(h2);
    expect(h1).not.toBe(h3);
  });

  it('disposes cleanly and falls back gracefully when WebGL is unavailable', () => {
    const desk = new ControlDesk(() => undefined, 4);
    const onChange = vi.fn();
    // Minimal stub canvas whose getContext returns null -> triggers clean no-webgl fallback
    const fakeCanvas = {
      width: 800,
      height: 500,
      clientWidth: 800,
      clientHeight: 500,
      style: {},
      dataset: {},
      getContext: () => null,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    } as unknown as HTMLCanvasElement;

    const xr = createXrDesk({ canvas: fakeCanvas, desk, onChange });
    expect(xr.state().mode).toBe('no-webgl');
    expect(onChange).toHaveBeenCalled();
    expect(() => xr.dispose()).not.toThrow();
    desk.dispose();
  });

  it('disposes every geometry and material inside the 4-panel rig without leaks', () => {
    const rig = buildCommandCenterRig();
    const disposeSpies: ReturnType<typeof vi.spyOn>[] = [];
    const seenGeo = new Set<THREE.BufferGeometry>();
    const seenMat = new Set<THREE.Material>();

    rig.scene.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        if (!seenGeo.has(obj.geometry)) {
          seenGeo.add(obj.geometry);
          disposeSpies.push(vi.spyOn(obj.geometry, 'dispose'));
        }
        const mat = obj.material as THREE.Material;
        if (!seenMat.has(mat)) {
          seenMat.add(mat);
          disposeSpies.push(vi.spyOn(mat, 'dispose'));
        }
      }
    });

    rig.dispose();
    expect(disposeSpies.length).toBeGreaterThanOrEqual(8);
    for (const spy of disposeSpies) {
      expect(spy).toHaveBeenCalledTimes(1);
    }
  });
});
