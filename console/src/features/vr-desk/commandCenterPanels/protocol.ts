import { DARK_STUDIO } from '../commandCenterState';
import { clampLines, drawText, fitText, font, wrapText } from './shared';

export type ProtocolView = { lines: string[]; older: number };

// What a protocol box shows of the entries, oldest at the top: the newest that fit into `maxLines`, each broken at
// its spaces. An entry stands whole or not at all — only an entry that is alone longer than the box is cut, with an
// ellipsis. `older` counts the entries before the oldest shown; the caller writes the line that says so.
export function protocolText(
  ctx: CanvasRenderingContext2D,
  entries: readonly string[],
  maxWidth: number,
  maxLines: number,
): ProtocolView {
  const blocks = entries.map((entry) => wrapText(ctx, entry, maxWidth));
  const shown: string[][] = [];
  let used = 0;
  for (let i = blocks.length - 1; i >= 0; i -= 1) {
    const block = blocks[i];
    // As soon as an entry stays out, the line that counts them takes one of the box.
    const room = Math.max(1, maxLines - (i > 0 ? 1 : 0));
    if (used + block.length <= room) {
      shown.unshift(block);
      used += block.length;
    } else if (shown.length > 0) {
      return { lines: shown.flat(), older: i + 1 };
    } else {
      // The newest entry alone is longer than the box: its beginning stands there, the ellipsis says it goes on.
      const lines = block.slice(0, room - 1);
      lines.push(fitText(ctx, `${block[room - 1]}…`, maxWidth));
      return { lines, older: i };
    }
  }
  return { lines: shown.flat(), older: 0 };
}

// What a box shows of entries read from the top, as the lines of a terminal: the first entries that stand whole,
// each broken at its spaces. `more` counts the entries after the last one shown; the caller writes the line that
// says so. Only a first entry that is alone longer than the box is cut, with an ellipsis.
export function leadingText(
  ctx: CanvasRenderingContext2D,
  entries: readonly string[],
  maxWidth: number,
  maxLines: number,
): { lines: string[]; more: number } {
  const blocks = entries.map((entry) => wrapText(ctx, entry, maxWidth));
  const lines: string[] = [];
  let left = maxLines;
  for (const [i, block] of blocks.entries()) {
    // As soon as an entry stays out, the line that counts the rest takes one of the box.
    const room = Math.max(1, left - (i < blocks.length - 1 ? 1 : 0));
    if (block.length <= room) {
      lines.push(...block);
      left -= block.length;
    } else if (lines.length === 0) {
      lines.push(...block.slice(0, room - 1), fitText(ctx, `${block[room - 1]}…`, maxWidth));
      return { lines, more: entries.length - 1 };
    } else {
      return { lines, more: entries.length - i };
    }
  }
  return { lines, more: 0 };
}

// The state of the line, broken for a box of this width: at most two lines, the second one ends with an ellipsis.
export function sessionLines(ctx: CanvasRenderingContext2D, note: string, maxWidth: number, size: number): string[] {
  ctx.font = font(600, size);
  return clampLines(ctx, wrapText(ctx, note, maxWidth), 2, maxWidth);
}

export type ProtocolBox = {
  x: number;
  // The centre of the first line of the session note.
  y: number;
  width: number;
  // The centre of the lowest line there is room for.
  last: number;
  size: number;
  pitch: number;
};

// Paints the protocol in one column: the lines of the session note first, then — half a line lower — the newest
// entries that fit above `last`. Says so in German when there is nothing to show.
export function paintProtocol(
  ctx: CanvasRenderingContext2D,
  session: readonly string[],
  entries: readonly string[],
  box: ProtocolBox,
): void {
  session.forEach((line, i) => {
    drawText(ctx, line, box.x, box.y + i * box.pitch, { size: box.size, weight: 600, color: DARK_STUDIO.textStrong });
  });
  let y = box.y + session.length * box.pitch + 12 + box.size / 2;
  const muted = { size: box.size, color: DARK_STUDIO.textMuted };
  if (entries.length === 0) {
    drawText(ctx, 'Noch kein Protokolleintrag', box.x, y, muted);
    return;
  }
  ctx.font = font(400, box.size, 'mono');
  const view = protocolText(ctx, entries, box.width, Math.floor((box.last - y) / box.pitch) + 1);
  if (view.older > 0) {
    drawText(ctx, `… ${view.older} ${view.older === 1 ? 'älterer Eintrag' : 'ältere Einträge'}`, box.x, y, muted);
    y += box.pitch;
  }
  const newest = view.lines.length - 1;
  view.lines.forEach((line, i) => {
    const color = i === newest ? DARK_STUDIO.textStrong : DARK_STUDIO.text;
    drawText(ctx, line, box.x, y + i * box.pitch, { size: box.size, mono: true, color });
  });
}

export type LinesBox = {
  x: number;
  // The centre of the first line.
  y: number;
  width: number;
  // The centre of the lowest line there is room for.
  last: number;
  size: number;
  pitch: number;
  mono?: boolean;
  // The colour of a line by what it says; without it every line takes the colour of the text.
  ink?: (line: string) => string;
};

// Paints entries read from the top — the lines of a terminal — in one column: whole entries only, and one line
// that counts the entries that have no room. Nothing is cut to make it fit.
export function paintLeading(ctx: CanvasRenderingContext2D, entries: readonly string[], box: LinesBox): void {
  ctx.font = font(400, box.size, box.mono === true ? 'mono' : 'sans');
  const view = leadingText(ctx, entries, box.width, Math.floor((box.last - box.y) / box.pitch) + 1);
  const style = { size: box.size, mono: box.mono } as const;
  view.lines.forEach((line, i) => {
    drawText(ctx, line, box.x, box.y + i * box.pitch, { ...style, color: box.ink?.(line) ?? DARK_STUDIO.text });
  });
  if (view.more > 0) {
    drawText(ctx, `… ${view.more} weitere ${view.more === 1 ? 'Zeile' : 'Zeilen'}`, box.x, box.y + view.lines.length * box.pitch, {
      ...style, color: DARK_STUDIO.textMuted,
    });
  }
}
