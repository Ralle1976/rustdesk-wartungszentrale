import { DARK_STUDIO } from '../commandCenterState';
import { drawPill } from './shared';

// How a control is painted that a reading account cannot use: its geometry stays where it is, so that the panel
// does not jump when the role changes; only the ink goes — the muted text and border tokens of the palette, on the
// surface that every unlit key already has.
export const UNAVAILABLE = {
  fill: DARK_STUDIO.surface,
  stroke: DARK_STUDIO.border,
  text: DARK_STUDIO.textMuted,
} as const;

// In the close view of the room a texture pixel is about half a screen pixel, so nothing here goes below 22.
const MARK = 22;

// The mark of a reading account in the title row of a panel, right-aligned like the pills of the other headers. It
// names the rule in the colour of a hint, as the header of the centre does for the same flag: reading is no alarm.
export function paintReadOnlyMark(ctx: CanvasRenderingContext2D, rightEdge: number, y: number): void {
  drawPill(ctx, 'Nur lesen', rightEdge, y, {
    size: MARK, weight: 700, color: DARK_STUDIO.warn, fill: DARK_STUDIO.surfaceElevated, stroke: DARK_STUDIO.warn,
    height: 36, align: 'right',
  });
}
