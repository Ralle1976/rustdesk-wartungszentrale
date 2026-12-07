import { describe, expect, it } from 'vitest';
import {
  PANEL_TEX,
  buildAllRegions,
  hitTestPanel,
  paintCenterPanel,
  paintDeskPanel,
  paintLeftPanel,
  paintRightPanel,
  paintStudioFloor,
} from './commandCenterPanels';
import {
  DARK_STUDIO, DEFAULT_DEVICES, QUICK_ACTIONS, STATUS_META, countAlerts, filterDevices, type HitRegion,
} from './commandCenterState';
import { captionIn, inkOf, makeMockCanvas2D, sampleModel, type MockCanvas } from './commandCenterTestKit';

// The painters of the four panels, by the name of the panel.
const PAINTERS = {
  center: paintCenterPanel,
  left: paintLeftPanel,
  right: paintRightPanel,
  desk: paintDeskPanel,
} as const;

describe('4-panel 3D VR Command Center', () => {
  it('keeps all hit regions strictly inside their respective texture bounds', () => {
    const regions = buildAllRegions(sampleModel());
    for (const panel of ['center', 'left', 'right', 'desk'] as const) {
      const { width, height } = PANEL_TEX[panel];
      expect(regions[panel].length).toBeGreaterThan(0);
      for (const r of regions[panel]) {
        expect(r.x).toBeGreaterThanOrEqual(0);
        expect(r.y).toBeGreaterThanOrEqual(0);
        expect(r.x + r.w).toBeLessThanOrEqual(width + 0.5);
        expect(r.y + r.h).toBeLessThanOrEqual(height + 0.5);
      }
    }
  });

  it('paints all 4 panels and static studio floor with full content, quick actions, and colorblind redundancy', () => {
    const model = sampleModel({ modifiers: ['ctrl'], hoveredRegionId: 'left-device-srv-prod-01' });
    const regions = buildAllRegions(model);

    const centerRec = makeMockCanvas2D();
    paintCenterPanel(centerRec.ctx, model, regions.center);
    expect(centerRec.texts.some((t) => t.includes('srv-prod-01'))).toBe(true);
    // The header says that the picture is made of sample data; it never claims a connection of its own.
    expect(centerRec.texts).toContain('● Anzeige mit Beispieldaten');
    expect(centerRec.texts).toContain('Monitor 1');
    expect(centerRec.texts).toContain('Terminal · srv-prod-01');

    const leftRec = makeMockCanvas2D();
    paintLeftPanel(leftRec.ctx, model, regions.left);
    expect(leftRec.texts).toContain('Geräte');
    expect(leftRec.texts).toContain('Beispieldaten');
    expect(leftRec.texts).toContain(`◆ ${countAlerts(DEFAULT_DEVICES)} Alarme`);
    expect(leftRec.texts).toContain('ws-buchhaltung-04');

    const rightRec = makeMockCanvas2D();
    paintRightPanel(rightRec.ctx, model, regions.right);
    expect(rightRec.texts).toContain('Telemetrie');
    expect(rightRec.texts).toContain('Beispieldaten');
    expect(rightRec.texts).toContain('Prozessor');
    expect(rightRec.texts).toContain('Arbeitsspeicher');
    expect(rightRec.texts).toContain('Festplatte');
    expect(rightRec.texts).toContain('Schnellbefehle');
    // Every command names its target and says what a click does — broken over the lines of its button.
    const commands = rightRec.texts.join(' ');
    expect(rightRec.texts).toContain('Ziel: srv-prod-01');
    for (const qa of QUICK_ACTIONS) {
      expect(rightRec.texts.some((t) => t === qa.label)).toBe(true);
    }
    expect(commands).toContain('sendet das Kürzel an die Sitzung');
    expect(commands).toContain('sendet Win+L an die Sitzung');
    expect(commands).toContain('nicht angebunden, wird nur');
    expect(commands).toContain('beendet die Sitzung');
    // The protocol shows the lines of the protocol, never a local digest: nothing here reads like an entry of a ledger.
    expect(rightRec.texts).toContain('Taste: ü');
    expect(rightRec.texts).toContain('Monitor 2 gewählt');
    expect(rightRec.texts.some((t) => t.includes('LEDGER'))).toBe(false);
    expect(rightRec.texts.some((t) => t.startsWith('#'))).toBe(false);
    expect(rightRec.texts.some((t) => t.includes('HASH-KETTE'))).toBe(false);

    const deskRec = makeMockCanvas2D();
    paintDeskPanel(deskRec.ctx, model, regions.desk);
    expect(deskRec.texts).toContain('Tastatur');
    expect(deskRec.texts).toContain('Tastfeld');
    expect(deskRec.texts).toContain('ü');
    expect(deskRec.texts).toContain('ö');
    expect(deskRec.texts).toContain('ä');
    expect(deskRec.texts).toContain('ß');
    expect(deskRec.texts).toContain('Strg');
    expect(deskRec.texts).toContain('Leertaste');
    expect(deskRec.texts.some((t) => t.startsWith('Trackpad'))).toBe(false);

    const floorRec = makeMockCanvas2D();
    paintStudioFloor(floorRec.ctx, 512, 512);
    expect(floorRec.fills).toBeGreaterThan(0);

    // Every status has a unique shape symbol for colorblind accessibility
    const shapes = new Set(Object.values(STATUS_META).map((m) => m.shape));
    expect(shapes.size).toBe(4);
  });

  it('sets every line in the page fonts and keeps to the smallest size of its panel', () => {
    const model = sampleModel({
      protocolLines: ['Taste: ü', 'Monitor 2 gewählt', 'Dienst-Neustart nicht ausgeführt: kein Befehl verbunden'],
      typedPreview: 'systemctl status',
    });
    const regions = buildAllRegions(model);
    const floor = { center: 24, left: 22, right: 22, desk: 22 } as const;

    for (const panel of ['center', 'left', 'right', 'desk'] as const) {
      const rec = makeMockCanvas2D();
      PAINTERS[panel](rec.ctx, model, regions[panel]);
      expect(rec.painted.length).toBeGreaterThan(5);
      for (const entry of rec.painted) {
        expect(entry.font, `${panel}: "${entry.text}"`).toMatch(/^(\d+ )?\d+px "IBM Plex (Sans|Mono)",/);
        expect(entry.size, `${panel}: "${entry.text}"`).toBeGreaterThanOrEqual(floor[panel]);
      }
    }
  });

  // The headings of the centre, by the tab that is on: the title of the window and the title of what the monitor
  // shows. A box that is too small for its heading loses lines, never the size of its writing.
  const CENTRE_HEADINGS = [
    {
      monitorView: 1,
      titles: ['Remote-Desktop · srv-prod-01 — Monitor 1', 'Terminal · srv-prod-01', 'Auslastung (Beispiel)'],
    },
    { monitorView: 2, titles: ['Remote-Desktop · srv-prod-01 — Monitor 2', 'Aufbau der Verbindung'] },
    { monitorView: 3, titles: ['Remote-Desktop · srv-prod-01 — Monitor 3', 'Protokoll'] },
    { monitorView: 4, titles: ['Remote-Desktop · srv-prod-01 — Monitor 4', 'Speicher und Sicherung'] },
    {
      monitorView: 'all',
      titles: [
        'Monitor 1 · Terminal und Dienste',
        'Monitor 2 · Aufbau der Verbindung',
        'Monitor 3 · Protokoll',
        'Monitor 4 · Speicher und Sicherung',
      ],
    },
  ] as const;

  it('sets every heading at the size of a heading, on every monitor of the centre and on the side panels', () => {
    for (const { monitorView, titles } of CENTRE_HEADINGS) {
      const model = sampleModel({ monitorView });
      const rec = makeMockCanvas2D();
      paintCenterPanel(rec.ctx, model, buildAllRegions(model).center);
      const hostname = rec.painted.find((entry) => entry.text === 'srv-prod-01')?.size;
      expect(hostname, `hostname at ${String(monitorView)}`).toBeGreaterThanOrEqual(34);
      for (const title of titles) {
        expect(rec.painted.find((entry) => entry.text === title)?.size, title).toBeGreaterThanOrEqual(34);
      }
    }

    const model = sampleModel();
    const regions = buildAllRegions(model);
    const sideHeadings = {
      left: ['Geräte'],
      right: ['Telemetrie', 'Schnellbefehle', 'Protokoll'],
      desk: ['Tastatur'],
    } as const;
    for (const panel of ['left', 'right', 'desk'] as const) {
      const rec = makeMockCanvas2D();
      PAINTERS[panel](rec.ctx, model, regions[panel]);
      for (const title of sideHeadings[panel]) {
        expect(rec.painted.find((entry) => entry.text === title)?.size, title).toBeGreaterThanOrEqual(28);
      }
    }
  });

  it('shows whole lines of the terminal and counts the ones that have no room, instead of cutting them', () => {
    const model = sampleModel();
    const rec = makeMockCanvas2D();
    paintCenterPanel(rec.ctx, model, buildAllRegions(model).center);
    const lines = DEFAULT_DEVICES[0].terminalLines;

    // The lines of the terminal stand between its title and the line that counts the rest.
    const first = rec.texts.indexOf('Terminal · srv-prod-01') + 1;
    const count = rec.texts.findIndex((text, i) => i > first && /^… \d+ weitere Zeilen$/.test(text));
    expect(count).toBeGreaterThan(first);
    const shown = rec.texts.slice(first, count);
    expect(shown.some((text) => text.endsWith('…'))).toBe(false);
    // What is shown is a whole number of the lines of the device, from the first on and in their order.
    const whole = lines.map((_, k) => lines.slice(0, k + 1).join(' ').replace(/\s+/g, ' '));
    const shownCount = whole.indexOf(shown.join(' ').replace(/\s+/g, ' ')) + 1;
    expect(shownCount, shown.join(' / ')).toBeGreaterThan(0);
    expect(rec.texts[count]).toBe(`… ${lines.length - shownCount} weitere Zeilen`);
    // The typed characters stand under the lines, at the prompt.
    expect(rec.texts).toContain('$ systemctl status_');
  });

  it('names the device the quick commands go to, and the device of the picture', () => {
    const model = sampleModel({ selectedDeviceId: 'ws-buchhaltung-04' });
    const regions = buildAllRegions(model);

    const rightRec = makeMockCanvas2D();
    paintRightPanel(rightRec.ctx, model, regions.right);
    expect(rightRec.texts).toContain('Ziel: ws-buchhaltung-04');

    const centerRec = makeMockCanvas2D();
    paintCenterPanel(centerRec.ctx, model, regions.center);
    expect(centerRec.texts).toContain('Remote-Desktop · ws-buchhaltung-04 — Monitor 1');
  });

  it('has Backspace, Enter, Tab and the arrow keys on the 3D keyboard, under their names', () => {
    const regions = buildAllRegions(sampleModel());
    const rec = makeMockCanvas2D();
    paintDeskPanel(rec.ctx, sampleModel(), regions.desk);
    const { width, height } = PANEL_TEX.desk;
    const captions = {
      Rücktaste: 'Backspace',
      Eingabe: 'Enter',
      Tab: 'Tab',
      '←': 'ArrowLeft',
      '↓': 'ArrowDown',
      '↑': 'ArrowUp',
      '→': 'ArrowRight',
    } as const;

    for (const [caption, code] of Object.entries(captions)) {
      const region = regions.desk.find((r) => r.id === `desk-key-${code}`);
      expect(region?.action, code).toMatchObject({ kind: 'press-key', key: { code } });
      // A click where the name is painted lands on the key: the region sits under its writing.
      const landed = rec.painted
        .filter((entry) => entry.text === caption)
        .some((entry) => hitTestPanel('desk', entry.x / width, 1 - entry.y / height, regions.desk)?.id === `desk-key-${code}`);
      expect(landed, `${caption} on ${code}`).toBe(true);
    }
  });

  it('keeps every hit region under the writing it belongs to', () => {
    const model = sampleModel({ deviceFilter: 'alert' });
    const regions = buildAllRegions(model);

    const leftRec = makeMockCanvas2D();
    paintLeftPanel(leftRec.ctx, model, regions.left);
    const left = PANEL_TEX.left;
    const devices = filterDevices(model.devices, 'alert').slice(0, 6);
    expect(devices.length).toBeGreaterThan(0);
    for (const device of devices) {
      const entry = leftRec.painted.find((candidate) => candidate.text === device.hostname);
      expect(entry, device.hostname).toBeDefined();
      expect(hitTestPanel('left', entry!.x / left.width, 1 - entry!.y / left.height, regions.left)?.action).toEqual({
        kind: 'select-device',
        deviceId: device.id,
        label: `Gerät: ${device.hostname}`,
      });
    }

    const rightRec = makeMockCanvas2D();
    paintRightPanel(rightRec.ctx, model, regions.right);
    const right = PANEL_TEX.right;
    for (const qa of QUICK_ACTIONS) {
      const entry = rightRec.painted.find((candidate) => candidate.text === qa.label);
      expect(entry, qa.label).toBeDefined();
      expect(hitTestPanel('right', entry!.x / right.width, 1 - entry!.y / right.height, regions.right)?.action).toEqual({
        kind: 'quick-action',
        action: qa.id,
        label: `Befehl: ${qa.label}`,
      });
    }
  });

  it('paints the state of the line first in the protocol, and says so in German only when there is nothing to show', () => {
    const sessionNote = 'Sitzung getrennt · Eingaben warten';
    const model = sampleModel({ sessionNote, protocolLines: ['Taste: ü', 'Monitor 2 gewählt', 'Umschalter: Win'] });
    const rec = makeMockCanvas2D();
    paintRightPanel(rec.ctx, model, buildAllRegions(model).right);
    const first = rec.texts.indexOf(sessionNote);
    expect(first).toBeGreaterThan(-1);
    expect(rec.texts.indexOf('Taste: ü')).toBeGreaterThan(first);
    expect(rec.texts.indexOf('Monitor 2 gewählt')).toBeGreaterThan(first);
    expect(rec.texts.indexOf('Umschalter: Win')).toBeGreaterThan(rec.texts.indexOf('Monitor 2 gewählt'));
    expect(rec.texts).not.toContain('Noch kein Protokolleintrag');

    const withoutLines = sampleModel({ sessionNote: 'Keine Sitzung · Eingaben werden nicht gesendet', protocolLines: [] });
    const empty = makeMockCanvas2D();
    paintRightPanel(empty.ctx, withoutLines, buildAllRegions(withoutLines).right);
    expect(empty.texts).toContain('Keine Sitzung · Eingaben werden nicht gesendet');
    expect(empty.texts).toContain('Noch kein Protokolleintrag');
    expect(empty.texts.some((t) => t.includes('LEDGER'))).toBe(false);
  });

  it('breaks long protocol lines and counts the entries that have no room, instead of cutting them', () => {
    const lines = Array.from({ length: 12 }, (_, i) => `Zeile ${i + 1}: Dienst neu gestartet an Beispielgerät`);
    const model = sampleModel({ protocolLines: lines });
    const rec = makeMockCanvas2D();
    paintRightPanel(rec.ctx, model, buildAllRegions(model).right);

    // The newest two entries fill the box, wrapped; the ten before them are counted in one line.
    expect(rec.texts).toContain('… 10 ältere Einträge');
    expect(rec.texts).toContain('Zeile 12: Dienst neu gestartet an');
    expect(rec.texts).toContain('Zeile 11: Dienst neu gestartet an');
    expect(rec.texts.some((t) => t.startsWith('Zeile 10:'))).toBe(false);
    expect(rec.texts.some((t) => t.endsWith('…'))).toBe(false);

    // An entry that is alone longer than the whole box ends with an ellipsis, not in the middle of a word.
    const endless = sampleModel({ protocolLines: ['x'.repeat(400)] });
    const cut = makeMockCanvas2D();
    paintRightPanel(cut.ctx, endless, buildAllRegions(endless).right);
    const last = cut.texts[cut.texts.length - 1];
    expect(last.endsWith('…')).toBe(true);
    expect(last.startsWith('xxxx')).toBe(true);
  });

  it('shows the state of the line in the footer, whatever it is, and never calls itself ready', () => {
    const notes = [
      'Sitzung verbunden · Eingaben gehen an die Sitzung',
      'Keine Sitzung · Eingaben werden nicht gesendet',
      'Sitzung getrennt · Eingaben warten',
      'Verbindung wird aufgebaut · Eingaben warten',
      'Nur lesen · Fernsteuerung ist für Ihre Rolle gesperrt',
    ];
    for (const [i, note] of notes.entries()) {
      const model = sampleModel({ sessionNote: note, disconnected: i % 2 === 1 });
      const rec = makeMockCanvas2D();
      paintCenterPanel(rec.ctx, model, buildAllRegions(model).center);
      expect(rec.texts, note).toContain(note);
      expect(rec.texts.some((t) => t.includes('Bereit'))).toBe(false);
      expect(rec.texts.some((t) => t.includes('AKTIV'))).toBe(false);
    }
  });

  it('tells a reading account that there is no line, instead of pointing at a field this role does not have', () => {
    const reader = sampleModel({
      readOnly: true, disconnected: true, sessionNote: 'Nur lesen · Fernsteuerung ist für Ihre Rolle gesperrt',
    });
    const rec = makeMockCanvas2D();
    paintCenterPanel(rec.ctx, reader, buildAllRegions(reader).center);
    expect(rec.texts).toContain('Nur lesen');
    expect(rec.texts).toContain('○ Kein Bild · Nur lesen');
    expect(rec.texts.some((t) => t.includes('Transport'))).toBe(false);
    expect(rec.texts.some((t) => t.includes('Sitzung getrennt'))).toBe(false);

    // A technician without a line is told where the line starts.
    const technician = sampleModel({ disconnected: true });
    const cut = makeMockCanvas2D();
    paintCenterPanel(cut.ctx, technician, buildAllRegions(technician).center);
    expect(cut.texts).toContain('Eine neue Verbindung startet oben im Feld „Transport“.');
    expect(cut.texts).toContain('○ Kein Bild · Sitzung getrennt');
  });

  it('keeps the picture of a monitor with the tab that is on, and names the monitor of a live frame', () => {
    const regions = buildAllRegions(sampleModel({ monitor: 1, monitorView: 3 }));
    const rec = makeMockCanvas2D();
    paintCenterPanel(rec.ctx, sampleModel({ monitor: 1, monitorView: 3 }), regions.center);
    expect(rec.texts).toContain('Remote-Desktop · srv-prod-01 — Monitor 3');
    expect(rec.texts).toContain('Protokoll');

    const frame = sampleModel({ monitor: 1, monitorView: 2, remoteFrame: {} as CanvasImageSource });
    const live = makeMockCanvas2D();
    paintCenterPanel(live.ctx, frame, buildAllRegions(frame).center);
    expect(live.texts).toContain('● Bild aus der Sitzung · Monitor 1');
    expect(live.texts).toContain('Monitor 2');
  });

  it('sets how a device answers on the first line of its row, right-aligned on the baseline of its name', () => {
    // A row has two lines: the name and how the machine answers, and under it the state, the role and the alerts. The
    // device with the longest line is chosen once: offline, so "nicht erreichbar · ausgewählt".
    for (const selectedDeviceId of ['srv-prod-01', 'nas-archiv-03']) {
      const model = sampleModel({ selectedDeviceId });
      const regions = buildAllRegions(model);
      const rec = makeMockCanvas2D();
      paintLeftPanel(rec.ctx, model, regions.left);

      for (const device of filterDevices(model.devices, model.deviceFilter).slice(0, 6)) {
        const row = regions.left.find((region) => region.id === `left-device-${device.id}`)!;
        expect(rec.painted.some((entry) => entry.text === device.hostname), device.hostname).toBe(true);
        const name = rec.painted.find((entry) => entry.text === device.hostname)!;
        const reach = device.status === 'offline' ? 'nicht erreichbar' : `${device.latencyMs} ms`;
        const state = rec.painted.find((entry) => entry.text === reach || entry.text === `${reach} · ausgewählt`)!;
        // First line — the baseline of the name, whatever the row has under it — and its right edge.
        expect(state.y, device.hostname).toBe(name.y);
        expect(rec.painted.some((entry) => entry.y > state.y && entry.y < row.y + row.h), device.hostname).toBe(true);
        expect(state.x, device.hostname).toBe(row.x + row.w - 12);
        expect(state.align, device.hostname).toBe('right');
        // The name keeps its whole length in what is left of the line.
        expect(name.x + rec.widthOf(name.text, name.size, name.font), device.hostname)
          .toBeLessThanOrEqual(state.x - rec.widthOf(state.text, state.size, state.font) - 12);
      }
    }
  });

  it('sets every quick command at one size, whole, in tiles of one size', () => {
    const model = sampleModel();
    const rec = makeMockCanvas2D();
    const regions = buildAllRegions(model);
    paintRightPanel(rec.ctx, model, regions.right);

    // What a tile carries — its command and what a click does — is set at the size of the other tiles, the longest
    // command ("Dienst neu starten") as well: whole, not cut and not smaller.
    const sizes = new Set<number>();
    for (const region of regions.right) {
      const inside = rec.painted.filter(
        (entry) => entry.x >= region.x && entry.x <= region.x + region.w && entry.y >= region.y && entry.y <= region.y + region.h,
      );
      expect(inside.length, region.id).toBeGreaterThan(1);
      expect(inside.some((entry) => entry.text.endsWith('…')), region.id).toBe(false);
      for (const entry of inside) sizes.add(entry.size);
    }
    expect(sizes.size).toBe(1);
  });

  it('paints what a reading account cannot use as closed, and says "Nur lesen" in the title row of both panels', () => {
    const CLOSED = { fill: DARK_STUDIO.surface, stroke: DARK_STUDIO.border };
    const byId = (regions: readonly HitRegion[], id: string): HitRegion => {
      const found = regions.find((entry) => entry.id === id);
      expect(found, id).toBeDefined();
      return found as HitRegion;
    };
    // The "Nur lesen" pill of a panel, by its edge in the colour of a hint: in the title row, at the right margin.
    const mark = (rec: MockCanvas, title: string, rightEdge: number): void => {
      const pill = rec.shapes.find((shape) => shape.kind === 'stroke' && shape.color === DARK_STUDIO.warn);
      expect(pill, title).toBeDefined();
      expect(pill!.y + pill!.h / 2, title).toBe(rec.painted.find((entry) => entry.text === title)!.y);
      expect(pill!.x + pill!.w, title).toBeCloseTo(rightEdge, 6);
    };

    // Telemetry: the pointer rests on one tile and another is pressed — a reading account gets no light for either.
    const tiles = sampleModel({ readOnly: true, hoveredRegionId: 'right-qa-lock', pressedRegionId: 'right-qa-disconnect' });
    const right = makeMockCanvas2D();
    paintRightPanel(right.ctx, tiles, buildAllRegions(tiles).right);
    expect(right.texts).toContain('Nur lesen');
    mark(right, 'Telemetrie', PANEL_TEX.right.width - 20);
    for (const region of buildAllRegions(tiles).right) {
      expect(inkOf(right, region), region.id).toEqual(CLOSED);
    }
    for (const qa of QUICK_ACTIONS) {
      expect(right.painted.find((entry) => entry.text === qa.label)?.color, qa.label).toBe(DARK_STUDIO.textMuted);
    }
    // A closed tile says why it is closed, not what a click would do.
    expect(right.texts.join(' ')).toContain('Ihre Rolle darf nicht fernsteuern');
    expect(right.texts.some((t) => t.startsWith('sendet') || t === 'beendet die Sitzung')).toBe(false);

    // Desk: the same for a key under the pointer and for a button of the pad that is pressed.
    const deskModel = sampleModel({ readOnly: true, hoveredRegionId: 'desk-key-Enter', pressedRegionId: 'desk-mouse-left' });
    const regions = buildAllRegions(deskModel);
    const desk = makeMockCanvas2D();
    paintDeskPanel(desk.ctx, deskModel, regions.desk);
    expect(desk.texts).toContain('Nur lesen');
    mark(desk, 'Tastatur', PANEL_TEX.desk.width - 20);
    for (const id of ['desk-key-Enter', 'desk-key-Space', 'desk-mod-shift', 'desk-mouse-left', 'desk-trackpad-surface']) {
      expect(inkOf(desk, byId(regions.desk, id)), id).toEqual(CLOSED);
    }
    expect(captionIn(desk, byId(regions.desk, 'desk-key-Enter'))?.color).toBe(DARK_STUDIO.textMuted);
    // Choosing what to look at is reading: the monitor keys stay as they are.
    const monitor = byId(regions.desk, 'desk-monitor-2');
    expect(inkOf(desk, monitor)).toEqual({ fill: DARK_STUDIO.surface, stroke: DARK_STUDIO.borderBright });
    expect(captionIn(desk, monitor)?.color).toBe(DARK_STUDIO.textStrong);

    // An account that may remote-control sees none of it: no mark, no rule, no closed box.
    const technician = sampleModel();
    const open = buildAllRegions(technician);
    const rightOpen = makeMockCanvas2D();
    paintRightPanel(rightOpen.ctx, technician, open.right);
    const deskOpen = makeMockCanvas2D();
    paintDeskPanel(deskOpen.ctx, technician, open.desk);
    for (const [rec, panel] of [[rightOpen, 'right'], [deskOpen, 'desk']] as const) {
      expect(rec.texts).not.toContain('Nur lesen');
      expect(rec.texts.some((t) => t.includes('fernsteuern'))).toBe(false);
      for (const region of open[panel]) {
        expect(inkOf(rec, region), region.id).not.toEqual(CLOSED);
      }
    }
    expect(rightOpen.painted.find((entry) => entry.text === 'Strg+Alt+Entf')?.color).toBe(DARK_STUDIO.textStrong);
  });
});
