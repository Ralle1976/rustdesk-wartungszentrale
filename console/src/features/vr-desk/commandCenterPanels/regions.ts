import type { HitRegion, PanelId } from '../commandCenterState';
import { buildCenterRegions } from './center';
import { buildDeskRegions } from './desk';
import { buildLeftRegions } from './left';
import { buildRightRegions } from './right';
import { PANEL_TEX, type CommandCenterRenderModel, type PanelRegions } from './shared';

// The hit regions of all four panels. They are built without a canvas, so nothing in them may depend on how wide
// a text turns out: the painters fit their text into the boxes these give them.
export function buildAllRegions(model: CommandCenterRenderModel): PanelRegions {
  return {
    center: buildCenterRegions(model.monitors),
    left: buildLeftRegions(model.devices, model.deviceFilter),
    right: buildRightRegions(),
    desk: buildDeskRegions(model.monitors, model.modifiers),
  };
}

// Converts Three.js UV coordinates (u: 0..1 left-to-right, v: 0..1 bottom-to-top) to Canvas pixel space and hits a region.
export function hitTestPanel(
  panel: PanelId,
  u: number,
  v: number,
  regions: readonly HitRegion[],
): HitRegion | null {
  const { width, height } = PANEL_TEX[panel];
  const px = u * width;
  const py = (1 - v) * height;
  for (const region of regions) {
    if (px >= region.x && px <= region.x + region.w && py >= region.y && py <= region.y + region.h) {
      return region;
    }
  }
  return null;
}
