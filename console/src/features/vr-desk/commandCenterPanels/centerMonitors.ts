import { DARK_STUDIO, STATUS_META, type CommandCenterDevice } from '../commandCenterState';
import { HEADING, LINE, TEXT, WELL, WINDOW } from './centerTheme';
import { paintLeading, paintProtocol, sessionLines } from './protocol';
import { TONES, drawText, fillRoundRect, metricTone, type CommandCenterRenderModel } from './shared';

const OVERVIEW_TITLES = [
  'Monitor 1 · Terminal und Dienste',
  'Monitor 2 · Aufbau der Verbindung',
  'Monitor 3 · Protokoll',
  'Monitor 4 · Speicher und Sicherung',
];

// The second monitor: the way the inputs take — from this console over the gateway to the machine.
export function paintConnection(
  ctx: CanvasRenderingContext2D,
  device: CommandCenterDevice,
  x: number,
  bodyY: number,
  w: number,
  bodyH: number,
): void {
  fillRoundRect(ctx, x + 12, bodyY, w - 24, bodyH, 8, WINDOW, DARK_STUDIO.borderBright);
  drawText(ctx, 'Aufbau der Verbindung', x + 32, bodyY + 40, { size: HEADING, weight: 700, color: DARK_STUDIO.accent });

  const nodes = [
    { label: 'Steuerpult', sub: 'Bedienung · Browser', color: DARK_STUDIO.accent },
    { label: 'gw-rustdesk-eu1', sub: 'Gateway · Beispiel', color: DARK_STUDIO.ok },
    { label: device.hostname, sub: `${device.os} · ${device.latencyMs} ms`, color: STATUS_META[device.status].color },
  ];
  const nodeW = 360;
  const nodeH = 120;
  const nodeY = bodyY + 220;
  const centres = [x + 24 + nodeW / 2, x + w / 2, x + w - 24 - nodeW / 2];

  // The path is drawn in a grey of its own: green would claim the connection is up, whatever the session says.
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.5)';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(centres[0], nodeY);
  ctx.lineTo(centres[2], nodeY);
  ctx.stroke();

  nodes.forEach((node, i) => {
    const centre = centres[i];
    fillRoundRect(ctx, centre - nodeW / 2, nodeY - nodeH / 2, nodeW, nodeH, 12, DARK_STUDIO.surface, node.color, 2.5);
    drawText(ctx, node.label, centre, nodeY - 18, {
      size: TEXT, weight: 700, color: DARK_STUDIO.textStrong, align: 'center', maxWidth: nodeW - 24,
    });
    drawText(ctx, node.sub, centre, nodeY + 22, { size: TEXT, color: DARK_STUDIO.textMuted, align: 'center', maxWidth: nodeW - 24 });
  });

  drawText(ctx, 'Beispieldaten: Durchsatz, Paketverlust und Bildrate werden hier nicht gemessen.', x + 32, bodyY + bodyH - 42, {
    size: TEXT, color: DARK_STUDIO.textMuted,
  });
}

// The third monitor: the protocol of this view — the state of the line first, then the newest entries that fit.
export function paintProtocolMonitor(
  ctx: CanvasRenderingContext2D,
  model: CommandCenterRenderModel,
  x: number,
  bodyY: number,
  w: number,
  bodyH: number,
): void {
  fillRoundRect(ctx, x + 12, bodyY, w - 24, bodyH, 8, WINDOW, DARK_STUDIO.borderBright);
  drawText(ctx, 'Protokoll', x + 32, bodyY + 40, { size: HEADING, weight: 700, color: DARK_STUDIO.accent });
  const session = sessionLines(ctx, model.sessionNote, w - 64, TEXT);
  paintProtocol(ctx, session, model.protocolLines, {
    x: x + 32, y: bodyY + 84, width: w - 64, last: bodyY + bodyH - 26, size: TEXT, pitch: 34,
  });
}

// The fourth monitor: the three volumes of the machine and how full they are.
export function paintVolumes(
  ctx: CanvasRenderingContext2D,
  device: CommandCenterDevice,
  x: number,
  bodyY: number,
  w: number,
  bodyH: number,
): void {
  fillRoundRect(ctx, x + 12, bodyY, w - 24, bodyH, 8, WINDOW, DARK_STUDIO.borderBright);
  drawText(ctx, 'Speicher und Sicherung', x + 32, bodyY + 40, { size: HEADING, weight: 700, color: DARK_STUDIO.accent });

  const volumes = [
    { name: 'Systemlaufwerk (/)', used: Math.max(22, device.diskPct - 14) },
    { name: 'Nutzerdaten (/var/lib/data)', used: device.diskPct },
    { name: 'Archiv (/backup/wal)', used: Math.min(96, device.diskPct + 4) },
  ];
  const barX = x + 32;
  const barW = w - 64;
  volumes.forEach((volume, i) => {
    const vy = bodyY + 104 + i * 100;
    const { tone, label } = metricTone(volume.used);
    const color = TONES[tone].color;
    drawText(ctx, volume.name, barX, vy, { size: TEXT, weight: 700, color: DARK_STUDIO.textStrong });
    // The bar carries no writing: the number and the state stand above it.
    drawText(ctx, `${TONES[tone].shape} ${volume.used} % · ${label}`, x + w - 32, vy, {
      size: TEXT, weight: 700, color, align: 'right',
    });
    fillRoundRect(ctx, barX, vy + 18, barW, 20, 6, WELL, DARK_STUDIO.border, 1);
    fillRoundRect(ctx, barX, vy + 18, Math.max(20, (barW * volume.used) / 100), 20, 6, color);
  });
}

// All four monitors at once: every cell shows the lines of its monitor that fit into it, in the order of the tabs.
export function paintOverview(
  ctx: CanvasRenderingContext2D,
  device: CommandCenterDevice,
  model: CommandCenterRenderModel,
  x: number,
  y: number,
  w: number,
  h: number,
): void {
  const gap = 12;
  const cellW = (w - gap * 3) / 2;
  const cellH = (h - gap * 3) / 2;
  const textX = 14;
  const textW = cellW - 28;
  // The bar of a cell is as high as its heading, and the lines start under it.
  const bar = 56;
  const firstY = 80;
  // The lines of the first, the second and the fourth monitor; the third shows the protocol.
  const samples = [
    device.terminalLines,
    ['Steuerpult · Browser', 'Gateway: gw-rustdesk-eu1 (Beispiel)', `Ziel: ${device.hostname} (${device.zone})`],
    [
      `Prozessor: ${device.cpuPct} % · Arbeitsspeicher: ${device.ramPct} %`,
      `Festplatte: ${device.diskPct} % belegt`,
      `Freigabe: ${device.sessionReason}`,
    ],
  ];

  OVERVIEW_TITLES.forEach((title, i) => {
    const cx = x + gap + (i % 2) * (cellW + gap);
    const cy = y + gap + Math.floor(i / 2) * (cellH + gap);
    fillRoundRect(ctx, cx, cy, cellW, cellH, 8, WINDOW, DARK_STUDIO.borderBright);
    fillRoundRect(ctx, cx, cy, cellW, bar, 8, DARK_STUDIO.surface);
    fillRoundRect(ctx, cx, cy + bar / 2, cellW, bar / 2, 0, DARK_STUDIO.surface);
    drawText(ctx, title, cx + textX, cy + bar / 2, {
      size: HEADING, weight: 700, color: DARK_STUDIO.textStrong, maxWidth: textW,
    });

    if (i === 2) {
      // The cell of the protocol shows what the protocol panel shows, in fewer lines.
      const session = sessionLines(ctx, model.sessionNote, textW, TEXT);
      paintProtocol(ctx, session, model.protocolLines, {
        x: cx + textX, y: cy + firstY, width: textW, last: cy + cellH - 20, size: TEXT, pitch: LINE,
      });
      return;
    }
    // The lines of the monitor from the top: whole lines, and one line that counts the rest.
    paintLeading(ctx, samples[i < 2 ? i : 2], {
      x: cx + textX, y: cy + firstY, width: textW, last: cy + cellH - 20, size: TEXT, pitch: LINE,
      mono: i === 0, ink: i === 0 ? terminalInk : undefined,
    });
  });
}

// The colour of a line of the terminal: what it says about its state, in the colour of that state.
export function terminalInk(line: string): string {
  if (line.includes('ALARM') || line.includes('WARN') || line.includes('Warning')) return DARK_STUDIO.warn;
  if (line.startsWith('●') || line.includes('active') || line.includes('True') || line.includes(' OK')) return DARK_STUDIO.ok;
  return DARK_STUDIO.text;
}
