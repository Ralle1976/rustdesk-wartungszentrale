import type { Modifier } from '../commands';
import { DARK_STUDIO, type HitAction, type HitRegion } from '../commandCenterState';
import { KEY_ROWS, MODIFIER_KEYS, SPACE_KEY, labelFor, type KeyDef } from '../keyboard';
import { UNAVAILABLE, paintReadOnlyMark } from './readOnly';
import { INK_ON_OK, drawText, fillRoundRect, paintPanelFrame, type CommandCenterRenderModel } from './shared';

type MouseButton = Extract<HitAction, { kind: 'trackpad-button' }>['button'];
type Box = { x: number; y: number; w: number; h: number };

// The smallest writing on the desk. In the close view of the room a texture pixel is about half a screen pixel, so
// nothing here goes below 24.
const ROW = 24;
const TITLE = 30;
const KEYBOARD = { x: 20, width: 1020 };
const KEY = { y: 64, h: 60, rowGap: 8, gap: 6 };
const BOTTOM = { y: 404, h: 60, w: 132, gap: 6 };
const SPACE = { x: KEYBOARD.x + 5 * (BOTTOM.w + BOTTOM.gap), w: 330 };
const SIDE = { x: 1064, w: 376 };
const MONITOR = { y: 62, h: 48, w: 56, gap: 8, allW: 120 };
const PAD = { y: 122, h: 204 };
const MOUSE = { y: 396, h: 60, gap: 6 };

// The keys under the trackpad, as wide as the three gaps between them leave under the pad. The two that scroll carry
// two lines, because an arrow alone does not say scroll — and wide enough for the word under the arrow.
const MOUSE_BUTTONS: readonly {
  button: MouseButton;
  label: string;
  lines: readonly string[];
  w: number;
}[] = [
  { button: 'left', label: 'Links', lines: ['Links'], w: 70 },
  { button: 'right', label: 'Rechts', lines: ['Rechts'], w: 86 },
  { button: 'scroll-up', label: 'Scrollen ↑', lines: ['↑', 'Scrollen'], w: 101 },
  { button: 'scroll-down', label: 'Scrollen ↓', lines: ['↓', 'Scrollen'], w: 101 },
];

// The keys of a row, left to right. A wide key takes the room of two keys, as on the keyboard.
function layoutRow(row: readonly KeyDef[], y: number): (Box & { key: KeyDef })[] {
  const units = row.reduce((sum, key) => sum + (key.wide === true ? 2 : 1), 0);
  const unit = (KEYBOARD.width - KEY.gap * (row.length - 1)) / units;
  const boxes: (Box & { key: KeyDef })[] = [];
  let x = KEYBOARD.x;
  for (const key of row) {
    const w = key.wide === true ? unit * 2 + KEY.gap : unit;
    boxes.push({ key, x, y, w, h: KEY.h });
    x += w + KEY.gap;
  }
  return boxes;
}

function layoutMouse(): (Box & (typeof MOUSE_BUTTONS)[number])[] {
  let x = SIDE.x;
  return MOUSE_BUTTONS.map((button) => {
    const box = { ...button, x, y: MOUSE.y, w: button.w, h: MOUSE.h };
    x += button.w + MOUSE.gap;
    return box;
  });
}

// What a key shows: the character of the level that is on, an arrow key its arrow, the space bar its name. Every
// other key keeps its name, whatever the levels are.
function keyCaption(key: KeyDef, shift: boolean, altGr: boolean): string {
  if (key.code === SPACE_KEY.code) return 'Leertaste';
  return labelFor(key, shift, altGr);
}

export function buildDeskRegions(monitors: number, modifiers: readonly Modifier[]): HitRegion[] {
  const regions: HitRegion[] = [];
  const shift = modifiers.includes('shift');
  const altGr = modifiers.includes('altGr');

  KEY_ROWS.forEach((row, i) => {
    for (const { key, x, y, w, h } of layoutRow(row, KEY.y + i * (KEY.h + KEY.rowGap))) {
      const caption = keyCaption(key, shift, altGr);
      regions.push({
        id: `desk-key-${key.code}`,
        panel: 'desk',
        x,
        y,
        w,
        h,
        action: { kind: 'press-key', key, label: caption === 'Leertaste' ? caption : `Taste: ${caption}` },
      });
    }
  });

  MODIFIER_KEYS.forEach((mod, i) => {
    regions.push({
      id: `desk-mod-${mod.modifier}`,
      panel: 'desk',
      x: KEYBOARD.x + i * (BOTTOM.w + BOTTOM.gap),
      y: BOTTOM.y,
      w: BOTTOM.w,
      h: BOTTOM.h,
      action: { kind: 'toggle-modifier', modifier: mod.modifier, label: `Umschalter: ${mod.label}` },
    });
  });
  regions.push({
    id: `desk-key-${SPACE_KEY.code}`,
    panel: 'desk',
    x: SPACE.x,
    y: BOTTOM.y,
    w: SPACE.w,
    h: BOTTOM.h,
    action: { kind: 'press-key', key: SPACE_KEY, label: 'Leertaste' },
  });

  const count = Math.max(1, Math.min(4, monitors));
  for (let i = 1; i <= count; i += 1) {
    regions.push({
      id: `desk-monitor-${i}`,
      panel: 'desk',
      x: SIDE.x + (i - 1) * (MONITOR.w + MONITOR.gap),
      y: MONITOR.y,
      w: MONITOR.w,
      h: MONITOR.h,
      action: { kind: 'select-monitor', monitor: i, label: `Monitor ${i}` },
    });
  }
  regions.push({
    id: 'desk-monitor-all',
    panel: 'desk',
    x: SIDE.x + count * (MONITOR.w + MONITOR.gap),
    y: MONITOR.y,
    w: MONITOR.allW,
    h: MONITOR.h,
    action: { kind: 'select-monitor', monitor: 'all', label: 'Alle Monitore' },
  });

  // The surface moves the pointer; the keys under it click and scroll.
  regions.push({
    id: 'desk-trackpad-surface',
    panel: 'desk',
    x: SIDE.x,
    y: PAD.y,
    w: SIDE.w,
    h: PAD.h,
    action: { kind: 'trackpad-surface', label: 'Tastfeld (Zeiger bewegen)' },
  });
  for (const { button, label, x, y, w, h } of layoutMouse()) {
    regions.push({
      id: `desk-mouse-${button}`,
      panel: 'desk',
      x,
      y,
      w,
      h,
      action: { kind: 'trackpad-button', button, label: `Tastfeld: ${label}` },
    });
  }

  return regions;
}

export function paintDeskPanel(
  ctx: CanvasRenderingContext2D,
  model: CommandCenterRenderModel,
  regions: readonly HitRegion[],
): void {
  const shift = model.modifiers.includes('shift');
  const altGr = model.modifiers.includes('altGr');
  paintPanelFrame(ctx, 'desk');

  drawText(ctx, 'Tastatur', 22, 32, { size: TITLE, weight: 700, color: DARK_STUDIO.textStrong });
  // What the 3D keys have typed so far — or that nothing was typed.
  fillRoundRect(ctx, 170, 10, 870, 40, 8, '#09101C', DARK_STUDIO.borderBright);
  const typed = model.typedPreview.slice(-42);
  if (typed === '') {
    drawText(ctx, 'Eingabe: leer', 186, 31, { size: ROW, mono: true, color: DARK_STUDIO.textMuted });
  } else {
    drawText(ctx, `Eingabe: ${typed}_`, 186, 31, { size: ROW, weight: 600, mono: true, color: DARK_STUDIO.accent });
  }
  drawText(ctx, 'Monitor', SIDE.x, 32, { size: ROW, color: DARK_STUDIO.textMuted });
  // A reading account may not type, click or drag on this desk: the title row says so, where nothing else stands.
  if (model.readOnly) paintReadOnlyMark(ctx, SIDE.x + SIDE.w, 32);

  for (const region of regions) {
    const action = region.action;
    // The hands of a reading account reach no machine. Every key but the monitor keys stays where it is, painted as
    // closed — no light under the pointer, none on a click. The monitor keys stay lit: choosing what to look at is reading.
    const closed = model.readOnly && action.kind !== 'select-monitor';
    const hovered = !closed && model.hoveredRegionId === region.id;
    const pressed = !closed && model.pressedRegionId === region.id;
    const middle = { x: region.x + region.w / 2, y: region.y + region.h / 2 + 1 };

    if (action.kind === 'press-key') {
      const caption = keyCaption(action.key, shift, altGr);
      fillRoundRect(
        ctx, region.x, region.y, region.w, region.h, 7,
        closed ? UNAVAILABLE.fill : pressed ? DARK_STUDIO.ok : hovered ? DARK_STUDIO.accentSoft
          : action.key.base.length === 1 ? DARK_STUDIO.surface : DARK_STUDIO.surfaceElevated,
        closed ? UNAVAILABLE.stroke : pressed ? DARK_STUDIO.ok : hovered ? DARK_STUDIO.accent : DARK_STUDIO.borderBright,
        hovered || pressed ? 3 : 1.5,
      );
      drawText(ctx, caption, middle.x, middle.y, {
        size: caption.length === 1 ? 28 : caption.length <= 3 ? 26 : ROW,
        weight: 700,
        color: closed ? UNAVAILABLE.text : pressed ? INK_ON_OK : DARK_STUDIO.textStrong,
        align: 'center',
        maxWidth: region.w - 12,
      });
    } else if (action.kind === 'toggle-modifier') {
      const active = model.modifiers.includes(action.modifier);
      const name = MODIFIER_KEYS.find((entry) => entry.modifier === action.modifier)?.label ?? action.modifier;
      fillRoundRect(
        ctx, region.x, region.y, region.w, region.h, 7,
        closed ? UNAVAILABLE.fill : active ? DARK_STUDIO.ok : hovered ? DARK_STUDIO.accentSoft : '#132036',
        closed ? UNAVAILABLE.stroke : active ? DARK_STUDIO.ok : hovered ? DARK_STUDIO.accent : DARK_STUDIO.borderBright,
        active || hovered ? 2.5 : 1.5,
      );
      drawText(ctx, name, middle.x, middle.y, {
        size: ROW, weight: 700, align: 'center', maxWidth: region.w - 12,
        color: closed ? UNAVAILABLE.text : active ? INK_ON_OK : DARK_STUDIO.textStrong,
      });
    } else if (action.kind === 'select-monitor') {
      const active = model.monitorView === action.monitor;
      fillRoundRect(
        ctx, region.x, region.y, region.w, region.h, 7,
        active ? DARK_STUDIO.ok : hovered ? DARK_STUDIO.accentSoft : DARK_STUDIO.surface,
        active ? DARK_STUDIO.ok : hovered ? DARK_STUDIO.accent : DARK_STUDIO.borderBright,
        active || hovered ? 2.5 : 1.5,
      );
      const caption = action.monitor === 'all' ? 'Alle' : String(action.monitor);
      drawText(ctx, caption, middle.x, middle.y, {
        size: action.monitor === 'all' ? ROW : 26, weight: 700, color: active ? INK_ON_OK : DARK_STUDIO.textStrong, align: 'center',
      });
    } else if (action.kind === 'trackpad-surface') {
      paintTrackpad(ctx, model, region.x, region.y, region.w, region.h, hovered);
    }
  }

  // The trackpad is named under it, where the writing cannot run into the pointer.
  drawText(ctx, 'Tastfeld', SIDE.x, 342, { size: ROW, weight: 700, color: DARK_STUDIO.textStrong });
  // To a reading account the pad is out of service, and the line under it says so: a hint to drag would promise a
  // pointer that cannot move.
  drawText(
    ctx,
    model.readOnly ? 'Eingaben werden nicht gesendet' : 'Zeiger durch Ziehen bewegen',
    SIDE.x,
    368,
    { size: ROW, color: DARK_STUDIO.textMuted },
  );

  for (const { button, lines, x, y, w, h } of layoutMouse()) {
    const id = `desk-mouse-${button}`;
    // The buttons of the pad are closed to a reading account too, like the pad itself.
    const closed = model.readOnly;
    const hovered = !closed && model.hoveredRegionId === id;
    const pressed = !closed && model.pressedRegionId === id;
    const color = closed ? UNAVAILABLE.text : pressed ? INK_ON_OK : DARK_STUDIO.textStrong;
    fillRoundRect(
      ctx, x, y, w, h, 7,
      closed ? UNAVAILABLE.fill : pressed ? DARK_STUDIO.ok : hovered ? DARK_STUDIO.accentSoft : DARK_STUDIO.surface,
      closed ? UNAVAILABLE.stroke : pressed ? DARK_STUDIO.ok : hovered ? DARK_STUDIO.accent : DARK_STUDIO.borderBright,
      hovered || pressed ? 2.5 : 1.5,
    );
    const style = { weight: 700, color, align: 'center', maxWidth: w - 12 } as const;
    if (lines.length === 1) {
      drawText(ctx, lines[0], x + w / 2, y + h / 2 + 1, { ...style, size: ROW });
    } else {
      drawText(ctx, lines[0], x + w / 2, y + 19, { ...style, size: 28 });
      drawText(ctx, lines[1], x + w / 2, y + 45, { ...style, size: ROW });
    }
  }
}

// The surface of the trackpad with the position of the pointer on it: a grid to read the movement against, and the
// crosshair where the finger is.
function paintTrackpad(
  ctx: CanvasRenderingContext2D,
  model: CommandCenterRenderModel,
  x: number,
  y: number,
  w: number,
  h: number,
  hovered: boolean,
): void {
  // To a reading account the pad is out of service as well: closed, and with no pointer of its own on it.
  if (model.readOnly) {
    fillRoundRect(ctx, x, y, w, h, 10, UNAVAILABLE.fill, UNAVAILABLE.stroke);
    return;
  }

  fillRoundRect(ctx, x, y, w, h, 10, '#0A111D', hovered ? DARK_STUDIO.accent : DARK_STUDIO.borderBright, hovered ? 3 : 2);
  ctx.strokeStyle = '#18263C';
  ctx.lineWidth = 1;
  for (let column = 1; column < 6; column += 1) {
    const px = x + (w / 6) * column;
    ctx.beginPath();
    ctx.moveTo(px, y + 8);
    ctx.lineTo(px, y + h - 8);
    ctx.stroke();
  }
  for (let line = 1; line < 4; line += 1) {
    const py = y + (h / 4) * line;
    ctx.beginPath();
    ctx.moveTo(x + 8, py);
    ctx.lineTo(x + w - 8, py);
    ctx.stroke();
  }

  const px = x + Math.max(0.06, Math.min(0.94, model.cursorU)) * w;
  const py = y + Math.max(0.08, Math.min(0.92, model.cursorV)) * h;
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.45)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(px - 16, py);
  ctx.lineTo(px + 16, py);
  ctx.moveTo(px, py - 16);
  ctx.lineTo(px, py + 16);
  ctx.stroke();
  ctx.fillStyle = DARK_STUDIO.accent;
  ctx.beginPath();
  ctx.arc(px, py, 6, 0, Math.PI * 2);
  ctx.fill();
}
