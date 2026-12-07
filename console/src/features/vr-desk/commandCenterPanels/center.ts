import { DARK_STUDIO, STATUS_META, type HitRegion } from '../commandCenterState';
import { MODIFIER_KEYS } from '../keyboard';
import { drawRemoteDesktopFeed } from './centerFeed';
import {
  INK_ON_OK, PANEL_TEX, activeDeviceOf, drawPill, drawText, fillRoundRect, paintPanelFrame,
  type CommandCenterRenderModel,
} from './shared';

// Nothing in this panel goes below 24 texture pixels; its hostname and its headings are 34. From the middle of the
// room a texture pixel is a little more than half a screen pixel.
const TEXT = 24;
const TITLE = 34;
const MARGIN = 20;
const TAB = { y: 88, h: 44, w: 150, allW: 184, gap: 10 };
const VIEW = { y: 144, h: 512 };
const FOOTER = { y: 668, h: 54 };

export function buildCenterRegions(monitors: number): HitRegion[] {
  const regions: HitRegion[] = [];
  const count = Math.max(1, Math.min(4, monitors));
  let x = MARGIN + 2;

  for (let i = 1; i <= count; i += 1) {
    regions.push({
      id: `center-monitor-${i}`,
      panel: 'center',
      x,
      y: TAB.y,
      w: TAB.w,
      h: TAB.h,
      action: { kind: 'select-monitor', monitor: i, label: `Monitor ${i}` },
    });
    x += TAB.w + TAB.gap;
  }
  regions.push({
    id: 'center-monitor-all',
    panel: 'center',
    x,
    y: TAB.y,
    w: TAB.allW,
    h: TAB.h,
    action: { kind: 'select-monitor', monitor: 'all', label: 'Alle Monitore' },
  });

  return regions;
}

export function paintCenterPanel(
  ctx: CanvasRenderingContext2D,
  model: CommandCenterRenderModel,
  regions: readonly HitRegion[],
): void {
  const { width } = PANEL_TEX.center;
  const device = activeDeviceOf(model);
  const status = STATUS_META[device.status];
  paintPanelFrame(ctx, 'center');

  // Header: the device, what it is, and what the picture below is made of.
  fillRoundRect(ctx, 14, 12, width - 28, 64, 8, DARK_STUDIO.surface, DARK_STUDIO.border);
  const offline = model.disconnected || device.status === 'offline';
  // A frame is always the picture of one monitor — the one the session delivers, which is not always the tab that is
  // on for a read-only account. It is named, so nobody takes monitor 1 for monitor 2.
  const picture = model.remoteFrame !== null
    ? { text: `● Bild aus der Sitzung · Monitor ${model.monitor}`, color: DARK_STUDIO.ok, stroke: DARK_STUDIO.borderBright }
    // A reading account is not an alarm: the header names the rule in the colour of a hint.
    : model.readOnly
      ? { text: '○ Kein Bild · Nur lesen', color: DARK_STUDIO.warn, stroke: DARK_STUDIO.warn }
      : offline
        ? {
          text: `○ Kein Bild · ${model.disconnected ? 'Sitzung getrennt' : 'Gerät offline'}`,
          color: DARK_STUDIO.alarm,
          stroke: DARK_STUDIO.alarm,
        }
        : { text: '● Anzeige mit Beispieldaten', color: DARK_STUDIO.text, stroke: DARK_STUDIO.borderBright };
  const pillW = drawPill(ctx, picture.text, width - 30, 44, {
    size: TEXT, weight: 700, color: picture.color, fill: DARK_STUDIO.surfaceElevated, stroke: picture.stroke,
    height: 40, align: 'right',
  });
  const pillX = width - 30 - pillW;
  drawText(ctx, status.shape, 30, 44, { size: TEXT, weight: 700, color: status.color });
  const hostX = 58;
  const hostW = drawText(ctx, device.hostname, hostX, 44, {
    size: TITLE, weight: 600, mono: true, color: DARK_STUDIO.textStrong, maxWidth: pillX - hostX - 300,
  });
  const metaX = hostX + hostW + 14;
  drawText(ctx, `· ${device.os} · Zone ${device.zone}`, metaX, 44, {
    size: TEXT, color: DARK_STUDIO.textMuted, maxWidth: pillX - 16 - metaX,
  });

  for (const region of regions) {
    if (region.action.kind !== 'select-monitor') continue;
    const active = model.monitorView === region.action.monitor;
    const hovered = model.hoveredRegionId === region.id;
    fillRoundRect(
      ctx, region.x, region.y, region.w, region.h, 8,
      active ? DARK_STUDIO.ok : hovered ? DARK_STUDIO.accentSoft : DARK_STUDIO.surface,
      active ? DARK_STUDIO.ok : hovered ? DARK_STUDIO.accent : DARK_STUDIO.borderBright,
      active || hovered ? 2.5 : 1.5,
    );
    drawText(ctx, region.action.label, region.x + region.w / 2, region.y + region.h / 2 + 1, {
      size: TEXT, weight: 700, color: active ? INK_ON_OK : DARK_STUDIO.textStrong, align: 'center',
    });
  }
  drawText(ctx, `Krümmung ${model.curvature}/5`, width - 26, TAB.y + TAB.h / 2, {
    size: TEXT, weight: 600, mono: true, color: DARK_STUDIO.textMuted, align: 'right',
  });

  drawRemoteDesktopFeed(ctx, device, model, MARGIN, VIEW.y, width - MARGIN * 2, VIEW.h);

  fillRoundRect(ctx, MARGIN, FOOTER.y, width - MARGIN * 2, FOOTER.h, 8, DARK_STUDIO.surface, DARK_STUDIO.border);
  const middle = FOOTER.y + FOOTER.h / 2;
  const right = width - MARGIN - 16;
  const held = model.modifiers.map((modifier) => MODIFIER_KEYS.find((key) => key.modifier === modifier)?.label ?? modifier);
  const heldW = drawText(ctx, `Umschalttasten: ${held.length > 0 ? held.join(' + ') : 'keine'}`, right, middle, {
    size: TEXT, color: DARK_STUDIO.textMuted, align: 'right',
  });
  // The state of the line, word for word: the footer has no state of its own and never calls itself ready.
  drawText(ctx, model.sessionNote, MARGIN + 16, middle, {
    size: TEXT, weight: 600, color: DARK_STUDIO.textStrong, maxWidth: right - heldW - 24 - (MARGIN + 16),
  });
}
