import {
  DARK_STUDIO,
  QUICK_ACTIONS,
  type HitRegion,
  type QuickActionId,
} from '../commandCenterState';
import { paintProtocol, sessionLines } from './protocol';
import { UNAVAILABLE, paintReadOnlyMark } from './readOnly';
import {
  PANEL_TEX, TONES, activeDeviceOf, clampLines, drawText, fillRoundRect, font, metricTone, paintPanelFrame, wrapText,
  type CommandCenterRenderModel,
} from './shared';

// One size for every row, value and hostname of this panel, one for the headings, one for its title. In the close view
// of the room a texture pixel is about half a screen pixel, so nothing here goes below 24.
const ROW = 24;
const SECTION = 30;
const TITLE = 32;
const MARGIN = 20;
const HEADER_Y = 38;
const INNER = PANEL_TEX.right.width - MARGIN * 2;

// What a quick command does in this room, in as few words as fit beside its neighbours: the panel writes it under
// the command, so nobody has to guess what a click sends.
const TARGETS: Record<QuickActionId, string> = {
  'ctrl-alt-del': 'sendet das Kürzel',
  lock: 'sendet Win+L',
  disconnect: 'beendet die Sitzung',
};
// What a reading account reads once under the tile row, instead of the rule on every tile: the tiles carry no
// click promise, the line under them says why they are closed.
const READER_NOTE = 'Nur lesen: Ihre Rolle darf nicht fernsteuern, gesendet wird nichts.';

const TELEMETRY = { y: 64, h: 148 };
const COMMAND = { heading: 236, y: 256, h: 96, gap: 8, pad: 12 };
const PROTOCOL = { heading: 484, y: 510, bottom: 18, line: 28 };

export function buildRightRegions(): HitRegion[] {
  const btnW = (INNER - COMMAND.gap * (QUICK_ACTIONS.length - 1)) / QUICK_ACTIONS.length;
  return QUICK_ACTIONS.map((command, i) => ({
    id: `right-qa-${command.id}`,
    panel: 'right',
    x: MARGIN + i * (btnW + COMMAND.gap),
    y: COMMAND.y,
    w: btnW,
    h: COMMAND.h,
    action: { kind: 'quick-action', action: command.id, label: `Befehl: ${command.label}` },
  }));
}

export function paintRightPanel(
  ctx: CanvasRenderingContext2D,
  model: CommandCenterRenderModel,
  regions: readonly HitRegion[],
): void {
  const { width, height } = PANEL_TEX.right;
  const device = activeDeviceOf(model);
  paintPanelFrame(ctx, 'right');

  drawText(ctx, 'Telemetrie', MARGIN, HEADER_Y, { size: TITLE, weight: 700, color: DARK_STUDIO.textStrong });
  // A reading account may send no command: the title row says so above the tiles that are painted as closed.
  if (model.readOnly) paintReadOnlyMark(ctx, width - MARGIN, HEADER_Y);
  paintTelemetry(ctx, device.hostname, device.cpuPct, device.ramPct, device.diskPct);

  drawText(ctx, 'Schnellbefehle', MARGIN, COMMAND.heading, { size: SECTION, weight: 700, color: DARK_STUDIO.textStrong });
  // The commands go to the selected device; its name stands right above them.
  drawText(ctx, `Ziel: ${device.hostname}`, width - MARGIN, COMMAND.heading, {
    size: ROW, weight: 600, mono: true, color: DARK_STUDIO.text, align: 'right', maxWidth: INNER - 214 - 16,
  });
  for (const region of regions) {
    if (region.action.kind !== 'quick-action') continue;
    const action = region.action;
    const spec = QUICK_ACTIONS.find((entry) => entry.id === action.action);
    if (spec === undefined) continue;
    // A reading account sends nothing. The tile keeps its place, carries its name in the muted ink of a control
    // out of service, and promises no click — the rule stands once under the row, not on every tile.
    const closed = model.readOnly;
    const hovered = !closed && model.hoveredRegionId === region.id;
    const pressed = !closed && model.pressedRegionId === region.id;
    const textW = region.w - COMMAND.pad * 2;

    fillRoundRect(
      ctx, region.x, region.y, region.w, region.h, 10,
      closed ? UNAVAILABLE.fill : pressed ? DARK_STUDIO.okSoft : hovered ? DARK_STUDIO.accentSoft : DARK_STUDIO.surface,
      closed ? UNAVAILABLE.stroke : pressed ? DARK_STUDIO.ok : hovered ? DARK_STUDIO.accent : DARK_STUDIO.borderBright,
      hovered || pressed ? 3 : 1.5,
    );
    drawText(ctx, spec.label, region.x + COMMAND.pad, region.y + 22, {
      size: ROW, weight: 700, color: closed ? UNAVAILABLE.text : DARK_STUDIO.textStrong, maxWidth: textW,
    });
    if (!closed) {
      ctx.font = font(400, ROW);
      const target = clampLines(ctx, wrapText(ctx, TARGETS[spec.id], textW), 2, textW);
      target.forEach((line, i) => {
        drawText(ctx, line, region.x + COMMAND.pad, region.y + 48 + i * 26, {
          size: ROW, color: DARK_STUDIO.text,
        });
      });
    }
  }
  if (model.readOnly) {
    drawText(ctx, READER_NOTE, MARGIN, COMMAND.y + COMMAND.h + 24, { size: ROW, color: DARK_STUDIO.textMuted });
  }

  drawText(ctx, 'Protokoll', MARGIN, PROTOCOL.heading, { size: SECTION, weight: 700, color: DARK_STUDIO.textStrong });
  paintProtocolBox(ctx, model, height);
}

// The values of the selected device. The numbers are sample data, and the card says so beside the name.
function paintTelemetry(ctx: CanvasRenderingContext2D, hostname: string, cpu: number, ram: number, disk: number): void {
  fillRoundRect(ctx, MARGIN, TELEMETRY.y, INNER, TELEMETRY.h, 10, DARK_STUDIO.surface, DARK_STUDIO.borderBright);
  const left = MARGIN + 16;
  const right = PANEL_TEX.right.width - MARGIN - 16;
  const captionY = TELEMETRY.y + 24;

  const sampleW = drawText(ctx, 'Beispieldaten', right, captionY, { size: ROW, color: DARK_STUDIO.textMuted, align: 'right' });
  drawText(ctx, hostname, left, captionY, {
    size: ROW, weight: 600, mono: true, color: DARK_STUDIO.textStrong, maxWidth: right - sampleW - 16 - left,
  });

  const metrics = [
    { label: 'Prozessor', pct: cpu },
    { label: 'Arbeitsspeicher', pct: ram },
    { label: 'Festplatte', pct: disk },
  ];
  for (const [i, metric] of metrics.entries()) {
    const y = TELEMETRY.y + 56 + i * 32;
    const { tone, label } = metricTone(metric.pct);
    const color = TONES[tone].color;

    drawText(ctx, metric.label, left, y, { size: ROW, weight: 700, color: DARK_STUDIO.textStrong });
    // The bar carries no writing: the state and the number stand beside it, whatever the value.
    const barX = MARGIN + 200;
    fillRoundRect(ctx, barX, y - 7, 200, 14, 7, '#0A111D', DARK_STUDIO.border, 1);
    fillRoundRect(ctx, barX, y - 7, Math.max(14, (200 * metric.pct) / 100), 14, 7, color);
    const valueW = drawText(ctx, `${metric.pct} %`, right, y, {
      size: ROW, weight: 600, mono: true, color: DARK_STUDIO.text, align: 'right',
    });
    drawText(ctx, `${TONES[tone].shape} ${label}`, right - valueW - 12, y, { size: ROW, weight: 700, color, align: 'right' });
  }
}

// The state of the line on its own strip, the protocol under it.
function paintProtocolBox(ctx: CanvasRenderingContext2D, model: CommandCenterRenderModel, height: number): void {
  const boxY = PROTOCOL.y;
  const boxH = height - PROTOCOL.bottom - boxY;
  const innerW = INNER - 32;
  const line = PROTOCOL.line;

  fillRoundRect(ctx, MARGIN, boxY, INNER, boxH, 10, '#0C1320', DARK_STUDIO.borderBright);
  const session = sessionLines(ctx, model.sessionNote, innerW, ROW);
  const stripH = session.length * line + 16;
  fillRoundRect(ctx, MARGIN + 1, boxY + 1, INNER - 2, stripH, 10, DARK_STUDIO.surfaceElevated);
  paintProtocol(ctx, session, model.protocolLines, {
    x: MARGIN + 16,
    y: boxY + 8 + line / 2,
    width: innerW,
    last: boxY + boxH - 23,
    size: ROW,
    pitch: line,
  });
}
