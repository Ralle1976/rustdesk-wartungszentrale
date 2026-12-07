import * as THREE from 'three';
import { PANEL_TEX } from './commandCenterPanels';
import type { PanelId } from './commandCenterState';
import { panelTextureScale } from './xrDeskTexture';

// The four panels of the room, in the order their pictures are made.
export const PANEL_IDS = Object.keys(PANEL_TEX) as PanelId[];

export type PanelCanvases = {
  contexts: Record<PanelId, CanvasRenderingContext2D | null>;
  textures: Record<PanelId, THREE.CanvasTexture>;
};

// The offscreen picture of every panel, made once: the context the painters draw into and the texture the room shows.
// A canvas is as fine as the device pixels of the screen: the painters keep drawing in the units of PANEL_TEX, and
// the scale for that is set once on a context that exists.
export function createPanelCanvases(devicePixelRatio: number | undefined, anisotropy: number): PanelCanvases {
  const scale = panelTextureScale(devicePixelRatio);
  const contexts = {} as Record<PanelId, CanvasRenderingContext2D | null>;
  const textures = {} as Record<PanelId, THREE.CanvasTexture>;
  for (const id of PANEL_IDS) {
    const offscreen = document.createElement('canvas');
    offscreen.width = PANEL_TEX[id].width * scale;
    offscreen.height = PANEL_TEX[id].height * scale;
    const context = offscreen.getContext('2d');
    if (context !== null) context.scale(scale, scale);
    contexts[id] = context;
    const texture = new THREE.CanvasTexture(offscreen);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = anisotropy;
    textures[id] = texture;
  }
  return { contexts, textures };
}
