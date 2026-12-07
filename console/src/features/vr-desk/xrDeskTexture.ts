import { SANS } from './commandCenterPanels/shared';
import { KEY_ROWS, SPACE_KEY, labelFor } from './keyboard';

// The picture of the desk that hangs in the room: the keyboard of the German layout, the screens of the far
// machine, the modifiers of the bar and the newest lines of the protocol. The picture is painted at most eight
// times a second — the panel in front of the person may be big, but it does not have to flicker.

// The size of the picture. It is the texture of the panel, so it wants a shape like a screen.
export const TEXTURE_WIDTH = 1024;
export const TEXTURE_HEIGHT = 640;

// Eight times a second: fast enough for a keystroke to show up at once, slow enough to spare the graphics card.
export const TEXTURE_HZ = 8;
export const TEXTURE_INTERVAL_MS = Math.round(1000 / TEXTURE_HZ);

// How many device pixels one unit of a panel's picture takes. A canvas is as fine as the screen, up to twice: the
// painters keep drawing in the units of PANEL_TEX, and the scene sets this scale once on the context.
export function panelTextureScale(devicePixelRatio: number | undefined): number {
  return Math.min(2, Math.max(1, devicePixelRatio || 1));
}

// The colours of the panel.
const BACKGROUND = '#0b0f14';
const PANEL = '#131b26';
const KEY = '#1b2534';
const KEY_LINE = '#33445c';
const ACTIVE = '#2f6f4f';
const INK = '#c7d3e0';
const INK_STRONG = '#e6edf5';
const MUTED = '#7d8ea3';

const MARGIN = 16;
const COLUMNS = 14;
const KEY_HEIGHT = 44;
const KEY_GAP = 6;

// What the picture shows. It is the state of the desk and the newest lines of its protocol.
export type DeskPicture = {
  monitor: number;
  monitors: number;
  modifiers: readonly string[];
  lines: readonly string[];
  distance: number;
  size: number;
  curvature: number;
};

// The drawing in numbers: a list of boxes and a list of lines of text. The layout is pure, so it can be checked
// without a canvas; the painter only puts it on the canvas.
export type DrawBox = { x: number; y: number; w: number; h: number; fill?: string; stroke?: string };
export type DrawText = { x: number; y: number; text: string; size: number; color?: string; align?: 'left' | 'center' | 'right' };
export type DeskLayout = { boxes: DrawBox[]; texts: DrawText[] };

// Whether the picture may be painted now. At most eight times a second, and never twice in a row.
export function mayPaint(now: number, last: number | null, interval: number = TEXTURE_INTERVAL_MS): boolean {
  if (last === null) return true;
  return now - last >= interval;
}

// The picture of the desk as a list of boxes and lines of text.
export function deskLayout(picture: DeskPicture): DeskLayout {
  const boxes: DrawBox[] = [];
  const texts: DrawText[] = [];
  const columnWidth = (TEXTURE_WIDTH - 2 * MARGIN) / COLUMNS;

  // The head: the name of the desk and the step its curvature stands at. Distance and size have no control any more.
  texts.push({ x: MARGIN, y: 32, text: 'VR-Steuerpult', size: 24, color: INK_STRONG });
  texts.push({ x: TEXTURE_WIDTH - MARGIN, y: 32, align: 'right', size: 17, color: MUTED, text: `Krümmung ${picture.curvature}` });

  // The panel behind the keys.
  let y = 48;
  boxes.push({ x: MARGIN, y, w: TEXTURE_WIDTH - 2 * MARGIN, h: KEY_ROWS.length * (KEY_HEIGHT + KEY_GAP) + KEY_GAP, fill: PANEL });

  // The keys, row by row. The row of fourteen function keys keeps the grid of fourteen columns; every other row is
  // shared out by units, a wide key taking two — so Tab, Backspace and Enter get their room and nothing spills.
  const inner = TEXTURE_WIDTH - 2 * MARGIN;
  for (const row of KEY_ROWS) {
    y += KEY_GAP;
    const units = row.reduce((sum, key) => sum + (key.wide === true ? 2 : 1), 0);
    const unit = units === COLUMNS ? columnWidth : (inner - KEY_GAP * (row.length - 1)) / units;
    let x = MARGIN;
    for (const key of row) {
      const w = (key.wide === true ? unit * 2 + KEY_GAP : unit) - KEY_GAP;
      boxes.push({ x, y, w, h: KEY_HEIGHT, fill: KEY, stroke: KEY_LINE });
      texts.push({ x: x + w / 2, y: y + KEY_HEIGHT / 2 + 6, align: 'center', size: 17, color: INK, text: labelFor(key, false, false) });
      x += w + KEY_GAP;
    }
    y += KEY_HEIGHT;
  }

  // The space bar spans the whole row, as it does on the desk.
  y += KEY_GAP;
  boxes.push({ x: MARGIN, y, w: TEXTURE_WIDTH - 2 * MARGIN, h: KEY_HEIGHT, fill: KEY, stroke: KEY_LINE });
  texts.push({ x: TEXTURE_WIDTH / 2, y: y + KEY_HEIGHT / 2 + 6, align: 'center', size: 17, color: MUTED, text: SPACE_KEY.base });

  // The screens of the far machine: the one that shows the picture is pressed.
  y += KEY_HEIGHT + 16;
  const monitorWidth = 92;
  for (let index = 1; index <= picture.monitors; index += 1) {
    const x = MARGIN + (index - 1) * (monitorWidth + KEY_GAP);
    const active = index === picture.monitor;
    boxes.push({ x, y, w: monitorWidth, h: 34, fill: active ? ACTIVE : KEY, stroke: KEY_LINE });
    texts.push({ x: x + monitorWidth / 2, y: y + 23, align: 'center', size: 16, color: active ? INK_STRONG : INK, text: `Monitor ${index}` });
  }

  // The modifiers of the bar: the ones that are held are lit.
  const modifierNames = ['Umschalt', 'Strg', 'Alt', 'AltGr', 'Win'];
  const modifierWidth = 118;
  const modifierX = MARGIN;
  const modifierY = y + 44;
  for (const [index, name] of modifierNames.entries()) {
    const x = modifierX + index * (modifierWidth + KEY_GAP);
    const active = picture.modifiers.includes(name);
    boxes.push({ x, y: modifierY, w: modifierWidth, h: 34, fill: active ? ACTIVE : KEY, stroke: KEY_LINE });
    texts.push({ x: x + modifierWidth / 2, y: modifierY + 23, align: 'center', size: 16, color: active ? INK_STRONG : MUTED, text: name });
  }

  // The newest lines of the protocol at the bottom.
  const logTop = modifierY + 48;
  boxes.push({ x: MARGIN, y: logTop, w: TEXTURE_WIDTH - 2 * MARGIN, h: TEXTURE_HEIGHT - logTop - MARGIN, fill: PANEL, stroke: KEY_LINE });
  const lines = picture.lines.slice(-6);
  for (const [index, line] of lines.entries()) {
    texts.push({ x: MARGIN + 12, y: logTop + 26 + index * 24, size: 17, color: INK, text: line });
  }

  return { boxes, texts };
}

// The picture on the canvas. The context is the only thing this needs, so the scene can hand over its own.
export type PaintContext = Pick<
  CanvasRenderingContext2D,
  'fillStyle' | 'strokeStyle' | 'font' | 'textAlign' | 'textBaseline' | 'clearRect' | 'fillRect' | 'strokeRect' | 'fillText'
>;

export function paintDesk(ctx: PaintContext, layout: DeskLayout): void {
  ctx.clearRect(0, 0, TEXTURE_WIDTH, TEXTURE_HEIGHT);
  ctx.fillStyle = BACKGROUND;
  ctx.fillRect(0, 0, TEXTURE_WIDTH, TEXTURE_HEIGHT);
  for (const box of layout.boxes) {
    if (box.fill !== undefined) {
      ctx.fillStyle = box.fill;
      ctx.fillRect(box.x, box.y, box.w, box.h);
    }
    if (box.stroke !== undefined) {
      ctx.strokeStyle = box.stroke;
      ctx.strokeRect(box.x, box.y, box.w, box.h);
    }
  }
  ctx.textBaseline = 'middle';
  for (const text of layout.texts) {
    ctx.fillStyle = text.color ?? INK;
    ctx.font = `${text.size}px ${SANS}`;
    ctx.textAlign = text.align ?? 'left';
    ctx.fillText(text.text, text.x, text.y);
  }
}
