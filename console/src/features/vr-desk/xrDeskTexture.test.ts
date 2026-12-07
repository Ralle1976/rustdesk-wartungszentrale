import { describe, expect, it } from 'vitest';
import { TEXTURE_HEIGHT, TEXTURE_INTERVAL_MS, TEXTURE_WIDTH, deskLayout, mayPaint, paintDesk, panelTextureScale, type DeskPicture, type PaintContext } from './xrDeskTexture';

const picture = (overrides: Partial<DeskPicture> = {}): DeskPicture => ({
  monitor: 2,
  monitors: 4,
  modifiers: ['Strg'],
  lines: ['Taste: ü', 'Kürzel: Strg+Alt+Entf'],
  distance: 3,
  size: 3,
  curvature: 3,
  ...overrides,
});

// A context that remembers what it was told to draw, so the painter can be checked without a canvas.
const recorder = () => {
  const boxes: { x: number; y: number; w: number; h: number }[] = [];
  const texts: { text: string; x: number; y: number }[] = [];
  const context: PaintContext = {
    fillStyle: '',
    strokeStyle: '',
    font: '',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    clearRect: () => undefined,
    fillRect: (x: number, y: number, w: number, h: number) => { boxes.push({ x, y, w, h }); },
    strokeRect: () => undefined,
    fillText: (text: string, x: number, y: number) => { texts.push({ text, x, y }); },
  };
  return { context, boxes, texts };
};

describe('xrDeskTexture', () => {
  it('mayPaint_letsTheFirstPictureThrough', () => {
    expect(mayPaint(1_000, null)).toBe(true);
  });

  it('mayPaint_waitsForTheNextEighthOfASecond', () => {
    expect(TEXTURE_INTERVAL_MS).toBe(125);
    expect(mayPaint(1_000, 1_000)).toBe(false);
    expect(mayPaint(1_124, 1_000)).toBe(false);
    expect(mayPaint(1_125, 1_000)).toBe(true);
  });

  it('mayPaint_paintsAtMostEightTimesInASecond', () => {
    let last: number | null = null;
    let paints = 0;
    for (let moment = 0; moment < 1_000; moment += 1) {
      if (!mayPaint(moment, last)) continue;
      last = moment;
      paints += 1;
    }
    expect(paints).toBeLessThanOrEqual(8);
    expect(paints).toBeGreaterThanOrEqual(7);
  });

  it('theLayout_showsEveryKeyOfTheGermanLayout', () => {
    const layout = deskLayout(picture());
    const labels = layout.texts.map((text) => text.text);
    expect(labels).toContain('ü');
    expect(labels).toContain('ö');
    expect(labels).toContain('ä');
    expect(labels).toContain('ß');
    expect(labels).toContain('F12');
    expect(labels).toContain('Esc');
  });

  it('theLayout_showsTheScreensOfTheFarMachine', () => {
    const layout = deskLayout(picture({ monitors: 4, monitor: 3 }));
    const labels = layout.texts.map((text) => text.text);
    expect(labels).toContain('Monitor 1');
    expect(labels).toContain('Monitor 4');
    expect(labels).not.toContain('Monitor 5');
  });

  it('theLayout_showsTheModifiersAndTheStep', () => {
    const layout = deskLayout(picture({ modifiers: ['Strg', 'Umschalt'] }));
    const labels = layout.texts.map((text) => text.text);
    expect(labels).toContain('Umschalt');
    expect(labels).toContain('Strg');
    expect(labels).toContain('AltGr');
    // Curvature is the only step left: distance and size have no control any more.
    expect(labels).toContain('Krümmung 3');
    expect(labels.some((label) => label.includes('Abstand') || label.includes('Größe'))).toBe(false);
  });

  it('theLayout_showsTheKeysThatDoNoCharacter', () => {
    const layout = deskLayout(picture());
    const labels = layout.texts.map((text) => text.text);
    expect(labels).toContain('Tab');
    expect(labels).toContain('Rücktaste');
    expect(labels).toContain('Eingabe');
    expect(labels).toEqual(expect.arrayContaining(['←', '↑', '↓', '→']));
  });

  it('theLayout_showsTheNewestLinesOfTheProtocol', () => {
    const layout = deskLayout(picture({ lines: ['Taste: ü', 'Kürzel: Strg+Alt+Entf', 'Monitor 3 gewählt'] }));
    const labels = layout.texts.map((text) => text.text);
    expect(labels).toContain('Taste: ü');
    expect(labels).toContain('Kürzel: Strg+Alt+Entf');
  });

  it('theLayout_keepsTheLastLinesOnly', () => {
    const lines = Array.from({ length: 20 }, (_, index) => `Zeile ${index}`);
    const layout = deskLayout(picture({ lines }));
    const labels = layout.texts.map((text) => text.text);
    expect(labels).toContain('Zeile 19');
    expect(labels).not.toContain('Zeile 0');
  });

  it('theLayout_staysInsideThePicture', () => {
    const layout = deskLayout(picture());
    for (const box of layout.boxes) {
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.y).toBeGreaterThanOrEqual(0);
      expect(box.x + box.w).toBeLessThanOrEqual(TEXTURE_WIDTH);
      expect(box.y + box.h).toBeLessThanOrEqual(TEXTURE_HEIGHT);
    }
  });

  it('thePainter_putsTheBoxesAndTheTextsOnTheCanvas', () => {
    const { context, boxes, texts } = recorder();
    paintDesk(context, deskLayout(picture()));
    expect(boxes.length).toBeGreaterThan(10);
    expect(texts.length).toBeGreaterThan(20);
    expect(texts.some((entry) => entry.text === 'VR-Steuerpult')).toBe(true);
  });

  it('thePainter_coversTheWholePicture', () => {
    const { context, boxes } = recorder();
    paintDesk(context, deskLayout(picture()));
    const background = boxes[0];
    expect(background).toMatchObject({ x: 0, y: 0, w: TEXTURE_WIDTH, h: TEXTURE_HEIGHT });
  });
});

describe('panelTextureScale', () => {
  it('followsTheDevicePixels_UpToTwice', () => {
    expect(panelTextureScale(1)).toBe(1);
    expect(panelTextureScale(1.5)).toBe(1.5);
    expect(panelTextureScale(2)).toBe(2);
    expect(panelTextureScale(3)).toBe(2);
  });

  it('isOne_WhereTheScreenSaysNothing', () => {
    expect(panelTextureScale(0)).toBe(1);
    expect(panelTextureScale(Number.NaN)).toBe(1);
    expect(panelTextureScale(undefined)).toBe(1);
  });
});
