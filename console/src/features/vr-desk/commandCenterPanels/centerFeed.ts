import { DARK_STUDIO, type CommandCenterDevice } from '../commandCenterState';
import { BAR, HEADING, LINE, SCREEN, TERMINAL, TEXT, WELL, WINDOW } from './centerTheme';
import { paintConnection, paintOverview, paintProtocolMonitor, paintVolumes, terminalInk } from './centerMonitors';
import { paintLeading } from './protocol';
import {
  clampLines, drawText, fillRoundRect, font, wrapText, type CommandCenterRenderModel,
} from './shared';

// The picture of the far machine in the middle panel. It is sample data unless a frame of the transport is supplied;
// the header of the panel says which of the two it is.
export function drawRemoteDesktopFeed(
  ctx: CanvasRenderingContext2D,
  device: CommandCenterDevice,
  model: CommandCenterRenderModel,
  x: number,
  y: number,
  w: number,
  h: number,
): void {
  if (model.remoteFrame !== null) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, w, h);
    ctx.clip();
    ctx.drawImage(model.remoteFrame, x, y, w, h);
    ctx.restore();
    return;
  }

  fillRoundRect(ctx, x, y, w, h, 10, SCREEN, DARK_STUDIO.borderBright);
  // A reading account has no line to the machine and cannot open one: the picture names the rule instead of
  // pointing at the field of the transport, which this role does not have.
  if (model.readOnly) {
    drawText(ctx, 'Nur lesen', x + w / 2, y + h / 2 - 26, {
      size: HEADING, weight: 700, color: DARK_STUDIO.textStrong, align: 'center',
    });
    drawText(ctx, 'Ihre Rolle darf nicht fernsteuern · keine Verbindung zu diesem Gerät.', x + w / 2, y + h / 2 + 30, {
      size: TEXT, color: DARK_STUDIO.textMuted, align: 'center',
    });
    return;
  }
  if (model.disconnected || device.status === 'offline') {
    const gone = model.disconnected;
    drawText(ctx, gone ? 'Sitzung getrennt' : `${device.hostname} ist offline`, x + w / 2, y + h / 2 - 26, {
      size: HEADING, weight: 700, color: DARK_STUDIO.textStrong, align: 'center',
    });
    drawText(ctx, gone ? 'Eine neue Verbindung startet oben im Feld „Transport“.' : 'Kein Bild von diesem Gerät · die Werte daneben sind Beispieldaten.', x + w / 2, y + h / 2 + 30, {
      size: TEXT, color: DARK_STUDIO.textMuted, align: 'center',
    });
    return;
  }

  // The picture follows the tab that is on: a read-only account may change what the room shows, even where it cannot
  // switch the far screen.
  const view = model.monitorView;
  if (view === 'all') {
    paintOverview(ctx, device, model, x, y, w, h);
  } else {
    paintWindow(ctx, device, model, view, x, y, w, h);
  }
  paintCursor(ctx, model, x, y, w, h);
}

// One monitor in a window: the bar names the machine and the monitor, the body shows what the monitor has.
function paintWindow(
  ctx: CanvasRenderingContext2D,
  device: CommandCenterDevice,
  model: CommandCenterRenderModel,
  view: number,
  x: number,
  y: number,
  w: number,
  h: number,
): void {
  // The bar of the window is its heading: as high as the writing in it.
  fillRoundRect(ctx, x + 12, y + 12, w - 24, 56, 6, DARK_STUDIO.surface, DARK_STUDIO.borderBright);
  ctx.fillStyle = DARK_STUDIO.ok;
  ctx.beginPath();
  ctx.arc(x + 30, y + 40, 6, 0, Math.PI * 2);
  ctx.fill();
  const barRight = x + w - 24;
  const serviceW = drawText(ctx, device.activeService, barRight, y + 40, {
    size: TEXT, weight: 600, mono: true, color: DARK_STUDIO.accent, align: 'right', maxWidth: 400,
  });
  drawText(ctx, `Remote-Desktop · ${device.hostname} — Monitor ${view}`, x + 48, y + 40, {
    size: HEADING, weight: 700, color: DARK_STUDIO.textStrong, maxWidth: barRight - serviceW - 24 - (x + 48),
  });

  const bodyY = y + 80;
  const bodyH = h - 92;
  if (view === 2) {
    paintConnection(ctx, device, x, bodyY, w, bodyH);
  } else if (view === 3) {
    paintProtocolMonitor(ctx, model, x, bodyY, w, bodyH);
  } else if (view === 4) {
    paintVolumes(ctx, device, x, bodyY, w, bodyH);
  } else {
    paintWorkplace(ctx, device, model, x, bodyY, w, bodyH);
  }
}

// The first monitor: a terminal with the typed characters at its prompt, and next to it the load of the machine.
function paintWorkplace(
  ctx: CanvasRenderingContext2D,
  device: CommandCenterDevice,
  model: CommandCenterRenderModel,
  x: number,
  bodyY: number,
  w: number,
  bodyH: number,
): void {
  const leftW = Math.floor((w - 36) * 0.61);
  const rightX = x + 24 + leftW;
  const rightW = w - 36 - leftW;

  fillRoundRect(ctx, x + 12, bodyY, leftW, bodyH, 8, TERMINAL, DARK_STUDIO.borderBright);
  fillRoundRect(ctx, x + 12, bodyY, leftW, 56, 8, BAR);
  fillRoundRect(ctx, x + 12, bodyY + 28, leftW, 28, 0, BAR);
  // The zone is in the header of the panel and under the chart; here it would make the title longer than the box.
  drawText(ctx, `Terminal · ${device.hostname}`, x + 28, bodyY + 28, {
    size: HEADING, weight: 600, mono: true, color: DARK_STUDIO.accent,
  });

  // The lines of the terminal, broken where they are longer than the window: whole lines only, and one line that
  // counts the lines that have no room above the prompt.
  const textX = x + 28;
  const textW = leftW - 32;
  const promptY = bodyY + bodyH - 108;
  paintLeading(ctx, device.terminalLines, {
    x: textX, y: bodyY + 80, width: textW, last: promptY - 10 - LINE / 2, size: TEXT, pitch: LINE, mono: true, ink: terminalInk,
  });

  fillRoundRect(ctx, x + 24, promptY, leftW - 24, 96, 6, WINDOW, DARK_STUDIO.accent);
  drawText(ctx, 'Getippte Zeichen (3D-Tastatur)', x + 40, promptY + 28, { size: TEXT, color: DARK_STUDIO.textMuted });
  const typed = model.typedPreview.slice(-42);
  drawText(ctx, `$ ${typed}_`, x + 40, promptY + 64, {
    size: TEXT, weight: 600, mono: true, color: typed === '' ? DARK_STUDIO.textMuted : DARK_STUDIO.accent,
  });

  fillRoundRect(ctx, rightX, bodyY, rightW, bodyH, 8, WINDOW, DARK_STUDIO.borderBright);
  const left = rightX + 18;
  const right = rightX + rightW - 18;
  drawText(ctx, 'Auslastung (Beispiel)', left, bodyY + 34, { size: HEADING, weight: 700, color: DARK_STUDIO.textStrong });

  // The chart carries no writing; the legend under it names the two lines.
  const chartY = bodyY + 56;
  const chartH = 104;
  fillRoundRect(ctx, left, chartY, right - left, chartH, 6, WELL, DARK_STUDIO.border, 1);
  ctx.strokeStyle = '#182436';
  ctx.lineWidth = 1;
  for (let g = 1; g <= 3; g += 1) {
    const gy = chartY + (chartH / 4) * g;
    ctx.beginPath();
    ctx.moveTo(left, gy);
    ctx.lineTo(right, gy);
    ctx.stroke();
  }
  paintWave(ctx, left, chartY, right - left, chartH, device.cpuPct, DARK_STUDIO.accent, 0.4);
  paintWave(ctx, left, chartY, right - left, chartH, device.ramPct, DARK_STUDIO.ok, 1.9);
  paintLegend(ctx, left, bodyY + 186, DARK_STUDIO.accent, 'Prozessor', device.cpuPct);
  paintLegend(ctx, left, bodyY + 218, DARK_STUDIO.ok, 'Arbeitsspeicher', device.ramPct);

  const row = (rowY: number, label: string, value: string): void => {
    drawText(ctx, label, left, rowY, { size: TEXT, color: DARK_STUDIO.textMuted });
    drawText(ctx, value, right, rowY, {
      size: TEXT, weight: 600, mono: true, color: DARK_STUDIO.text, align: 'right', maxWidth: right - left - 110,
    });
  };
  row(bodyY + 258, 'Zone', `${device.zone} · ${device.latencyMs} ms`);
  row(bodyY + 292, 'Dienst', device.activeService);
  // The reason is a sentence, not a name: it gets lines of its own.
  drawText(ctx, 'Freigabe', left, bodyY + 334, { size: TEXT, color: DARK_STUDIO.textMuted });
  ctx.font = font(400, TEXT);
  clampLines(ctx, wrapText(ctx, device.sessionReason, right - left), 2, right - left).forEach((line, i) => {
    drawText(ctx, line, left, bodyY + 366 + i * LINE, { size: TEXT, color: DARK_STUDIO.text });
  });
}

// A line of the load over time, the same for the same values: a wave around the load, clipped to the chart.
function paintWave(
  ctx: CanvasRenderingContext2D,
  chartX: number,
  chartY: number,
  chartW: number,
  chartH: number,
  basePct: number,
  color: string,
  phase: number,
): void {
  ctx.strokeStyle = color;
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  const steps = 18;
  for (let s = 0; s <= steps; s += 1) {
    const px = chartX + (chartW / steps) * s;
    const jitter = Math.sin(s * 0.8 + phase) * 8 + Math.cos(s * 1.3 + phase) * 4;
    const pct = Math.max(8, Math.min(96, basePct + jitter));
    const py = chartY + chartH - (pct / 100) * (chartH - 16) - 8;
    if (s === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.stroke();
}

// A short line in the colour of the chart, the name, the value.
function paintLegend(ctx: CanvasRenderingContext2D, x: number, y: number, color: string, name: string, pct: number): void {
  ctx.fillStyle = color;
  ctx.fillRect(x, y - 2, 22, 4);
  drawText(ctx, `${name} ${pct} %`, x + 34, y, { size: TEXT, color: DARK_STUDIO.text });
}

// The pointer of the far machine, at the position the trackpad moved it to.
function paintCursor(ctx: CanvasRenderingContext2D, model: CommandCenterRenderModel, x: number, y: number, w: number, h: number): void {
  const cx = x + 28 + Math.max(0, Math.min(1, model.cursorU)) * (w - 56);
  const cy = y + 66 + Math.max(0, Math.min(1, model.cursorV)) * (h - 90);
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, 14, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(56, 189, 248, 0.22)';
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(cx, cy);
  ctx.lineTo(cx + 14, cy + 12);
  ctx.lineTo(cx + 6, cy + 13);
  ctx.lineTo(cx + 9, cy + 21);
  ctx.lineTo(cx + 5, cy + 23);
  ctx.lineTo(cx + 2, cy + 15);
  ctx.lineTo(cx - 2, cy + 19);
  ctx.closePath();
  ctx.fillStyle = DARK_STUDIO.textStrong;
  ctx.fill();
  ctx.strokeStyle = DARK_STUDIO.bg;
  ctx.lineWidth = 1.8;
  ctx.stroke();
  ctx.restore();
}
