import type { CommandCenterRenderModel } from './commandCenterPanels';
import { DEFAULT_DEVICES, INITIAL_AUDIT_ENTRIES } from './commandCenterState';

// A complete model of the command centre with sample data, for the tests of the room and of its panels: a field that
// is added to the model is added here, once. Nothing in the page imports this file.
export function sampleModel(overrides: Partial<CommandCenterRenderModel> = {}): CommandCenterRenderModel {
  return {
    devices: DEFAULT_DEVICES,
    selectedDeviceId: 'srv-prod-01',
    deviceFilter: 'all',
    monitor: 1,
    monitorView: 1,
    monitors: 4,
    modifiers: [],
    auditEntries: INITIAL_AUDIT_ENTRIES,
    protocolLines: ['Taste: ü', 'Monitor 2 gewählt'],
    typedPreview: 'systemctl status',
    hoveredRegionId: null,
    pressedRegionId: null,
    cursorU: 0.5,
    cursorV: 0.5,
    curvature: 3,
    distance: 3,
    size: 3,
    disconnected: false,
    readOnly: false,
    sessionNote: 'Sitzung verbunden · Eingaben gehen an die Sitzung',
    remoteFrame: null,
    ...overrides,
  };
}

export type PaintedText = {
  text: string;
  x: number;
  y: number;
  size: number;
  font: string;
  color: string;
  align: CanvasTextAlign;
};

export type Box = { x: number; y: number; w: number; h: number };

// A box a painter filled or stroked — a key, a tile, a pill — with the colour the context had at that moment.
export type PaintedShape = Box & { kind: 'fill' | 'stroke'; color: string };

export type MockCanvas = {
  ctx: CanvasRenderingContext2D;
  texts: string[];
  painted: PaintedText[];
  shapes: PaintedShape[];
  fills: number;
  // How wide the context makes a line, for a test that sets one line beside another.
  widthOf: (text: string, size: number, font: string) => number;
};

// A context that remembers every line it was told to draw — where, how big, in which font, in which colour and set
// how — and every box it filled or stroked, and measures a line by its characters, so that wrapping is the same on
// every run: a mono font at three fifths of its size for every character, the sans at about the share of its size
// the page font needs for German text.
export function makeMockCanvas2D(): MockCanvas {
  const painted: PaintedText[] = [];
  const shapes: PaintedShape[] = [];
  let fills = 0;
  const noop = () => undefined;
  const gradient = { addColorStop: noop };
  const fontSize = (): number => Number(/(\d+(?:\.\d+)?)px/.exec(ctx.font)?.[1] ?? 0);
  const widthOf = (text: string, size: number, font: string): number =>
    [...text].length * size * (font.includes('IBM Plex Mono') ? 0.6 : 0.46);

  // The box of the path since it began, from the points its lines touch: the rounded corners lie inside it.
  let path = { x: 0, y: 0, right: 0, bottom: 0 };
  const touch = (x: number, y: number): void => {
    path = {
      x: Math.min(path.x, x), y: Math.min(path.y, y), right: Math.max(path.right, x), bottom: Math.max(path.bottom, y),
    };
  };
  const box = (): Box => ({ x: path.x, y: path.y, w: path.right - path.x, h: path.bottom - path.y });
  // The painters set a colour and nothing else; the type of the context allows a gradient or a pattern as well.
  const ink = (): string => String(ctx.fillStyle);
  const edge = (): string => String(ctx.strokeStyle);
  const ctx = {
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    font: '',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    clearRect: noop,
    fillRect: (x: number, y: number, w: number, h: number) => {
      fills += 1;
      shapes.push({ kind: 'fill', x, y, w, h, color: ink() });
    },
    strokeRect: (x: number, y: number, w: number, h: number) => {
      shapes.push({ kind: 'stroke', x, y, w, h, color: edge() });
    },
    fillText: (text: string, x: number, y: number) => {
      painted.push({ text, x, y, size: fontSize(), font: ctx.font, color: ink(), align: ctx.textAlign });
    },
    beginPath: () => {
      path = { x: Infinity, y: Infinity, right: -Infinity, bottom: -Infinity };
    },
    closePath: noop,
    moveTo: touch,
    lineTo: touch,
    quadraticCurveTo: noop,
    arc: noop,
    rect: noop,
    clip: noop,
    save: noop,
    restore: noop,
    fill: () => {
      fills += 1;
      shapes.push({ kind: 'fill', ...box(), color: ink() });
    },
    stroke: () => {
      shapes.push({ kind: 'stroke', ...box(), color: edge() });
    },
    drawImage: noop,
    createRadialGradient: () => gradient,
    measureText: (text: string) => ({ width: widthOf(text, fontSize(), ctx.font) }),
  } as unknown as CanvasRenderingContext2D;
  return {
    ctx,
    painted,
    shapes,
    widthOf,
    get texts() {
      return painted.map((entry) => entry.text);
    },
    get fills() {
      return fills;
    },
  };
}

// The colours a box was last painted in — its fill and its edge — or nothing, where no painter came to this box.
export function inkOf(rec: MockCanvas, box: Box): { fill: string | undefined; stroke: string | undefined } {
  // A key can begin at a fraction of a pixel, so a box is compared with a little room and not digit for digit.
  const at = rec.shapes.filter(
    (shape) => Math.abs(shape.x - box.x) < 0.01 && Math.abs(shape.y - box.y) < 0.01
      && Math.abs(shape.x + shape.w - box.x - box.w) < 0.01 && Math.abs(shape.y + shape.h - box.y - box.h) < 0.01,
  );
  const last = (kind: PaintedShape['kind']): string | undefined => {
    const ofKind = at.filter((shape) => shape.kind === kind);
    return ofKind.length === 0 ? undefined : ofKind[ofKind.length - 1].color;
  };
  return { fill: last('fill'), stroke: last('stroke') };
}

// The writing a painter set in the middle of a box: the caption of a key, where a name alone would not tell keys
// apart — the keyboard has a key "2" beside the monitor key "2".
export function captionIn(rec: MockCanvas, box: Box): PaintedText | undefined {
  return rec.painted.find(
    (entry) => entry.align === 'center' && Math.abs(entry.x - (box.x + box.w / 2)) < 0.01 && entry.y === box.y + box.h / 2 + 1,
  );
}
