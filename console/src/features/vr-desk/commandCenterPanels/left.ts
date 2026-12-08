import {
  DARK_STUDIO,
  STATUS_META,
  countAlerts,
  filterDevices,
  type CommandCenterDevice,
  type DeviceFilter,
  type HitRegion,
} from '../commandCenterState';
import {
  PANEL_TEX, drawPill, drawText, fillRoundRect, paintPanelFrame, type CommandCenterRenderModel, type PillStyle,
} from './shared';

// One size for every row, value and hostname of this panel, one for its title. In the close view of the room a
// texture pixel is about half a screen pixel, so nothing here goes below 24.
const ROW = 24;
const TITLE = 32;
const MARGIN = 20;
const HEADER_Y = 38;

const FILTERS: readonly { id: DeviceFilter; label: string }[] = [
  { id: 'all', label: 'Alle' },
  { id: 'online', label: 'Online' },
  { id: 'alert', label: 'Alarme' },
  { id: 'offline', label: 'Offline' },
];
const FILTER = { y: 78, h: 42, gap: 8 };

// Six cards fill the panel below the filters. A seventh device and every one after it are counted, not drawn — the
// panel does not get smaller type for them.
const CARD = { y: 136, h: 84, gap: 8, shown: 6 };
const CARD_INNER = PANEL_TEX.left.width - MARGIN * 2;

export function buildLeftRegions(devices: readonly CommandCenterDevice[], filter: DeviceFilter): HitRegion[] {
  const regions: HitRegion[] = [];
  const filterW = (CARD_INNER - FILTER.gap * (FILTERS.length - 1)) / FILTERS.length;

  for (let i = 0; i < FILTERS.length; i += 1) {
    const spec = FILTERS[i];
    regions.push({
      id: `left-filter-${spec.id}`,
      panel: 'left',
      x: MARGIN + i * (filterW + FILTER.gap),
      y: FILTER.y,
      w: filterW,
      h: FILTER.h,
      action: { kind: 'set-filter', filter: spec.id, label: `Filter: ${spec.label}` },
    });
  }

  // The regions follow the list that is drawn: the first six that pass the filter, in its order.
  const visible = filterDevices(devices, filter).slice(0, CARD.shown);
  for (let i = 0; i < visible.length; i += 1) {
    const device = visible[i];
    regions.push({
      id: `left-device-${device.id}`,
      panel: 'left',
      x: MARGIN,
      y: CARD.y + i * (CARD.h + CARD.gap),
      w: CARD_INNER,
      h: CARD.h,
      action: { kind: 'select-device', deviceId: device.id, label: `Gerät: ${device.hostname}` },
    });
  }

  return regions;
}

export function paintLeftPanel(
  ctx: CanvasRenderingContext2D,
  model: CommandCenterRenderModel,
  regions: readonly HitRegion[],
): void {
  const { width } = PANEL_TEX.left;
  paintPanelFrame(ctx, 'left');
  const matching = filterDevices(model.devices, model.deviceFilter);
  const visible = matching.slice(0, CARD.shown);
  const alerts = countAlerts(model.devices);

  drawText(ctx, 'Geräte', MARGIN, HEADER_Y, { size: TITLE, weight: 700, color: DARK_STUDIO.textStrong });
  // The numbers of the devices are made up, and the header says so; the alert count stands left of that.
  const sampleW = drawPill(ctx, 'Beispieldaten', width - MARGIN, HEADER_Y, {
    size: ROW, color: DARK_STUDIO.textMuted, fill: DARK_STUDIO.surface, height: 36, align: 'right',
  });
  if (alerts > 0) {
    const text = `◆ ${alerts} ${alerts === 1 ? 'Alarm' : 'Alarme'}`;
    drawPill(ctx, text, width - MARGIN - sampleW - 12, HEADER_Y, {
      size: ROW, weight: 700, color: DARK_STUDIO.alarm, fill: DARK_STUDIO.panel, stroke: DARK_STUDIO.alarm, height: 36, align: 'right',
    });
  }

  for (const region of regions) {
    if (region.action.kind !== 'set-filter') continue;
    const active = model.deviceFilter === region.action.filter;
    const hovered = model.hoveredRegionId === region.id;
    const ink = active ? DARK_STUDIO.accent : DARK_STUDIO.text;
    fillRoundRect(
      ctx, region.x, region.y, region.w, region.h, 8,
      active ? DARK_STUDIO.accentSoft : DARK_STUDIO.surface,
      active ? DARK_STUDIO.accent : hovered ? '#7DD3FC' : DARK_STUDIO.borderBright,
      active || hovered ? 2.5 : 1.5,
    );
    drawText(ctx, region.action.label.slice('Filter: '.length), region.x + region.w / 2, region.y + region.h / 2 + 1, {
      size: ROW, weight: 700, color: ink, align: 'center',
    });
  }

  if (visible.length === 0) {
    drawText(ctx, 'Keine Geräte in diesem Filter.', width / 2, 260, {
      size: ROW + 2, color: DARK_STUDIO.textMuted, align: 'center',
    });
    return;
  }

  for (const region of regions) {
    if (region.action.kind !== 'select-device') continue;
    const action = region.action;
    const device = visible.find((entry) => entry.id === action.deviceId);
    if (device === undefined) continue;
    const selected = device.id === model.selectedDeviceId;
    const hovered = model.hoveredRegionId === region.id;
    const meta = STATUS_META[device.status];
    const fill = selected ? DARK_STUDIO.surfaceElevated : DARK_STUDIO.surface;
    const edge = selected ? DARK_STUDIO.accent : hovered ? '#7DD3FC' : DARK_STUDIO.borderBright;

    fillRoundRect(ctx, region.x, region.y, region.w, region.h, 10, fill, edge, selected || hovered ? 3 : 1.5);
    // The strip on the left names the state a second time, for a look that does not read the small pill.
    ctx.fillStyle = selected ? DARK_STUDIO.accent : meta.color;
    ctx.fillRect(region.x + 2, region.y + 8, 6, region.h - 16);

    // Top line: the hostname, and how the machine answers at its right — on the baseline of the name, so that it
    // stands at the same height in every row. The state and the count of alerts moved to the line under it: with
    // the pill beside the name, "nicht erreichbar · ausgewählt" left no room for a name as long as "nas-archiv-03".
    const top = region.y + 27;
    const right = region.x + region.w - 12;
    const reach = device.status === 'offline' ? 'nicht erreichbar' : `${device.latencyMs} ms`;
    const state = selected ? `${reach} · ausgewählt` : reach;
    const stateW = drawText(ctx, state, right, top, { size: ROW, color: DARK_STUDIO.text, align: 'right' });
    // The name stands on the same left edge as the state and the role under it: one inset per card, not three.
    const hostX = region.x + 12;
    drawText(ctx, device.hostname, hostX, top, {
      size: ROW, weight: 600, mono: true, color: DARK_STUDIO.textStrong, maxWidth: right - stateW - 12 - hostX,
    });

    // Bottom line: the state, what the machine is, and how many alerts it has.
    const bottom = region.y + 59;
    const pill: PillStyle = { size: ROW, weight: 700, height: 32, color: meta.color, fill, stroke: meta.color };
    const alertW = device.alerts > 0
      ? drawPill(ctx, `${meta.shape} ${device.alerts}`, right, bottom, { ...pill, align: 'right' })
      : 0;
    const statusW = drawPill(ctx, `${meta.shape} ${meta.word}`, region.x + 12, bottom, pill);
    const roleX = region.x + 12 + statusW + 12;
    drawText(ctx, device.role, roleX, bottom, {
      size: ROW, color: DARK_STUDIO.textMuted, maxWidth: right - alertW - 16 - roleX,
    });
  }

  const hidden = matching.length - visible.length;
  if (hidden > 0) {
    drawText(ctx, `${hidden} weitere Geräte`, width / 2, CARD.y + CARD.shown * (CARD.h + CARD.gap) + 14, {
      size: ROW, color: DARK_STUDIO.textMuted, align: 'center',
    });
  }
}
