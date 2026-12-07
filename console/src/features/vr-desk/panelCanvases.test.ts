import { afterEach, describe, expect, it, vi } from 'vitest';
import { PANEL_TEX } from './commandCenterPanels';
import type { PanelId } from './commandCenterState';
import { createPanelCanvases } from './panelCanvases';

type FakeContext = { scale: (x: number, y: number) => void };
type FakeCanvas = {
  width: number;
  height: number;
  context: FakeContext | null;
  getContext: () => FakeContext | null;
};

// A document whose canvases remember their size and the scale their context was given. As in a browser, a canvas
// hands out the same context every time it is asked, or none at all.
const fakeDocument = (withContext = true): { made: FakeCanvas[]; scales: () => [number, number][] } => {
  const made: FakeCanvas[] = [];
  const scales: [number, number][] = [];
  vi.stubGlobal('document', {
    createElement: (): FakeCanvas => {
      const context: FakeContext | null = withContext ? { scale: (x, y) => scales.push([x, y]) } : null;
      const canvas = { width: 0, height: 0, context, getContext: () => context };
      made.push(canvas);
      return canvas;
    },
  });
  return { made, scales: () => scales };
};

const ORDER: PanelId[] = ['center', 'left', 'right', 'desk'];

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('createPanelCanvases', () => {
  it('makesACanvas_AsFineAsTheScreen_AndSetsTheScaleOnce', () => {
    const { made, scales } = fakeDocument();
    const { contexts, textures } = createPanelCanvases(2, 4);
    expect(made.map((canvas) => [canvas.width, canvas.height])).toEqual(
      ORDER.map((id) => [PANEL_TEX[id].width * 2, PANEL_TEX[id].height * 2]),
    );
    for (const [index, id] of ORDER.entries()) {
      expect(contexts[id]).toBe(made[index].context);
      expect(textures[id].image).toBe(made[index]);
      expect(textures[id].anisotropy).toBe(4);
    }
    // Once per canvas: the painters draw in the units of the picture and never set a scale of their own.
    expect(scales()).toEqual(ORDER.map(() => [2, 2]));
  });

  it('keepsTheUnitOfThePicture_WhereTheScreenHasNoFinePixels', () => {
    const { made, scales } = fakeDocument();
    createPanelCanvases(undefined, 1);
    expect(made.map((canvas) => [canvas.width, canvas.height])).toEqual(
      ORDER.map((id) => [PANEL_TEX[id].width, PANEL_TEX[id].height]),
    );
    expect(scales()).toEqual(ORDER.map(() => [1, 1]));
  });

  it('handsOutNoContext_WhereTheBrowserGivesNone', () => {
    fakeDocument(false);
    const { contexts, textures } = createPanelCanvases(2, 4);
    expect(Object.values(contexts)).toEqual([null, null, null, null]);
    expect(Object.keys(textures)).toEqual(ORDER);
  });
});
