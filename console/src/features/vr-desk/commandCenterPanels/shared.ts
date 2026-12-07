import type { Modifier } from '../commands';
import {
  DARK_STUDIO,
  type AuditEntry,
  type CommandCenterDevice,
  type DeviceFilter,
  type HitRegion,
  type MonitorView,
  type PanelId,
} from '../commandCenterState';

// The size of the canvas behind every panel. The scene stretches these over panels of the same aspect, so a size
// here changes how much a texture pixel is worth on screen — the text sizes below are chosen for these numbers.
export const PANEL_TEX = {
  center: { width: 1280, height: 740 },
  left: { width: 640, height: 740 },
  right: { width: 640, height: 740 },
  desk: { width: 1460, height: 480 },
} as const;

export type CommandCenterRenderModel = {
  devices: readonly CommandCenterDevice[];
  selectedDeviceId: string;
  deviceFilter: DeviceFilter;
  monitor: number;
  monitorView: MonitorView;
  monitors: number;
  modifiers: readonly Modifier[];
  auditEntries: readonly AuditEntry[];
  protocolLines: readonly string[];
  typedPreview: string;
  hoveredRegionId: string | null;
  pressedRegionId: string | null;
  cursorU: number;
  cursorV: number;
  curvature: number;
  distance: number;
  size: number;
  disconnected: boolean;
  // A reading account gets no line and cannot open one.
  readOnly: boolean;
  // The state of the line in one line above the protocol: inputs go out, wait, or do not go.
  sessionNote: string;
  remoteFrame: CanvasImageSource | null;
};

export type PanelRegions = {
  center: HitRegion[];
  left: HitRegion[];
  right: HitRegion[];
  desk: HitRegion[];
};

// The two faces of the page, self-hosted under /fonts. Every string of the panels goes through `drawText`, so the
// canvas shows the same type as the HTML and never the font of the operating system.
export const SANS = '"IBM Plex Sans", system-ui, sans-serif';
export const MONO = '"IBM Plex Mono", Consolas, ui-monospace, monospace';

// The weights the page hosts: Sans in 400, 600 and 700, Mono in 400 and 600. A weight that is not hosted would be
// matched to the next one anyway, so the type stops it here.
export type Weight = 400 | 600 | 700;
export type Face = 'sans' | 'mono';

// Ink for writing on a filled ok element (an active tab, a pressed key): the text colours of the palette are too
// light for it.
export const INK_ON_OK = '#041A12';

export function font(weight: Weight, size: number, face: Face = 'sans'): string {
  return `${weight} ${size}px ${face === 'mono' ? MONO : SANS}`;
}

export type TextStyle = {
  size: number;
  color: string;
  weight?: Weight;
  mono?: boolean;
  align?: CanvasTextAlign;
  // Ends the line with an ellipsis when the text is wider.
  maxWidth?: number;
};

// Draws one line with the page fonts and returns how wide it is, so the next element can stand beside it.
export function drawText(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, style: TextStyle): number {
  ctx.font = font(style.weight ?? 400, style.size, style.mono === true ? 'mono' : 'sans');
  ctx.fillStyle = style.color;
  ctx.textAlign = style.align ?? 'left';
  ctx.textBaseline = 'middle';
  const line = style.maxWidth === undefined ? text : fitText(ctx, text, style.maxWidth);
  ctx.fillText(line, x, y);
  return ctx.measureText(line).width;
}

// Panel space is finite: a line that does not fit ends with an ellipsis, measured and not counted in characters.
export function fitText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let low = 0;
  let high = text.length - 1;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (ctx.measureText(`${text.slice(0, middle)}…`).width <= maxWidth) low = middle;
    else high = middle - 1;
  }
  return `${text.slice(0, low)}…`;
}

// Breaks a text at its spaces into lines of at most `maxWidth`, measured with the font set on the context. A word
// that is wider than a line is broken where the line ends, so nothing is lost.
export function wrapText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const lines: string[] = [];
  let line = '';
  for (const word of text.split(' ')) {
    const joined = line === '' ? word : `${line} ${word}`;
    if (ctx.measureText(joined).width <= maxWidth) {
      line = joined;
      continue;
    }
    if (line !== '') lines.push(line);
    let rest = word;
    while (ctx.measureText(rest).width > maxWidth) {
      const end = Math.max(1, fitText(ctx, rest, maxWidth).length - 1);
      lines.push(rest.slice(0, end));
      rest = rest.slice(end);
    }
    line = rest;
  }
  if (line !== '') lines.push(line);
  return lines;
}

// The first `max` lines of a text that wrapped into more; the last one kept takes the rest, as far as an ellipsis
// reaches.
export function clampLines(ctx: CanvasRenderingContext2D, lines: readonly string[], max: number, maxWidth: number): string[] {
  if (lines.length <= max) return [...lines];
  return [...lines.slice(0, max - 1), fitText(ctx, lines.slice(max - 1).join(' '), maxWidth)];
}

// Helper for crisp rounded rectangles on standard CanvasRenderingContext2D.
export function fillRoundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  radius: number,
  fill: string,
  stroke?: string,
  lineWidth = 1.5,
): void {
  const r = Math.min(radius, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke !== undefined) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = lineWidth;
    ctx.stroke();
  }
}

export type PillStyle = TextStyle & { height: number; fill: string; stroke?: string };

// A rounded label around a short text, as wide as the text and its padding. `x` is the left edge, or the right edge
// of a pill aligned right. Returns the width, for whatever stands next to it.
export function drawPill(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, style: PillStyle): number {
  const pad = 12;
  ctx.font = font(style.weight ?? 400, style.size, style.mono === true ? 'mono' : 'sans');
  const width = ctx.measureText(text).width + pad * 2;
  const left = style.align === 'right' ? x - width : style.align === 'center' ? x - width / 2 : x;
  fillRoundRect(ctx, left, y - style.height / 2, width, style.height, style.height / 2, style.fill, style.stroke);
  drawText(ctx, text, left + width / 2, y + 1, {
    size: style.size, weight: style.weight, mono: style.mono, color: style.color, align: 'center',
  });
  return width;
}

export type Tone = 'ok' | 'warn' | 'alarm';

// Colour and shape of a state, always together: the shape says it where the colour cannot.
export const TONES: Record<Tone, { shape: string; color: string }> = {
  ok: { shape: '●', color: DARK_STUDIO.ok },
  warn: { shape: '▲', color: DARK_STUDIO.warn },
  alarm: { shape: '◆', color: DARK_STUDIO.alarm },
};

// The state of a load in three steps: from 75 percent it is high, from 88 percent critical.
export function metricTone(pct: number): { tone: Tone; label: string } {
  if (pct >= 88) return { tone: 'alarm', label: 'kritisch' };
  if (pct >= 75) return { tone: 'warn', label: 'hoch' };
  return { tone: 'ok', label: 'ok' };
}

export function activeDeviceOf(model: CommandCenterRenderModel): CommandCenterDevice {
  return model.devices.find((d) => d.id === model.selectedDeviceId) ?? model.devices[0];
}

// The common ground of the four panels: the dark fill, a bright frame and the cyan strip along the top.
export function paintPanelFrame(ctx: CanvasRenderingContext2D, panel: PanelId): void {
  const { width, height } = PANEL_TEX[panel];
  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = DARK_STUDIO.panel;
  ctx.fillRect(0, 0, width, height);
  ctx.strokeStyle = DARK_STUDIO.borderBright;
  ctx.lineWidth = 3;
  ctx.strokeRect(2, 2, width - 4, height - 4);
  ctx.fillStyle = DARK_STUDIO.accent;
  ctx.fillRect(0, 0, width, 4);
}

// Static studio floor radial grid painted ONCE at startup (0 per-frame redraws, 0 lights).
export function paintStudioFloor(ctx: CanvasRenderingContext2D, width: number, height: number): void {
  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = DARK_STUDIO.bg;
  ctx.fillRect(0, 0, width, height);

  const cx = width / 2;
  const cy = height * 0.52;

  const gradient = ctx.createRadialGradient(cx, cy, 20, cx, cy, width * 0.48);
  gradient.addColorStop(0, 'rgba(56, 189, 248, 0.14)');
  gradient.addColorStop(0.5, 'rgba(30, 41, 59, 0.24)');
  gradient.addColorStop(1, 'rgba(11, 15, 23, 0)');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, width, height);

  // Subtle Cartesian studio grid
  ctx.strokeStyle = 'rgba(51, 65, 85, 0.35)';
  ctx.lineWidth = 1;
  const step = 40;
  for (let x = 0; x <= width; x += step) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, height);
    ctx.stroke();
  }
  for (let y = 0; y <= height; y += step) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(width, y);
    ctx.stroke();
  }

  // Concentric VR command center rings
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.28)';
  ctx.lineWidth = 2;
  for (const radius of [120, 220, 320]) {
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.stroke();
  }
}
