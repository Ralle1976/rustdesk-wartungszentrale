import { expect, test, type Page } from '@playwright/test';
import { WITH_RULE, ensureOwner, invitation, newContext, plugInKey, registerWithWord } from './harness';
import { VR_DIR, ensureProofDirs, errorWatch, settledAnchors, shoot } from './proof';

const ROOM = ['header', '.desk-transport', '.xr-desk-canvas', '.xr-desk p.hinweis[data-mode]'];
const PANEL = ['.desk-transport', '.desk .desk-pad', '.desk .desk-log'];
const ANSWER = ['.desk-transport', '.xr-desk-canvas', '[data-testid="xr-last-action"]'];
const VIEWS = [
  ['Telemetrie', 'steuerpult-ansicht-telemetrie'],
  ['Geräte', 'steuerpult-ansicht-geraete'],
] as const;

// Where the pad stands against the keyboard: beside it where the width allows a side, under it where it does not.
async function padAgainstKeyboard(page: Page): Promise<{ keyboardRight: number; keyboardBottom: number; padLeft: number; padTop: number }> {
  return page.evaluate(() => {
    const keyboard = document.querySelector('.desk-main')?.getBoundingClientRect();
    const pad = document.querySelector('.desk-pad')?.getBoundingClientRect();
    if (!keyboard || !pad) throw new Error('the panel shows neither keyboard nor pad');
    return { keyboardRight: keyboard.right, keyboardBottom: keyboard.bottom, padLeft: pad.left, padTop: pad.top };
  });
}

// The rows of keys as they stand on the screen: the keys whose line ends before the edge of the row, and the
// keys under the smallest target, 24 px wide (WCAG 2.5.8) and the 44 px of a touch target in height.
async function keyRows(page: Page): Promise<{ row: string; openLine: string; small: string }[]> {
  return page.evaluate(() =>
    Array.from(document.querySelectorAll<HTMLElement>('.desk [data-row]')).map((row) => {
      const edge = row.getBoundingClientRect().right;
      const keys = Array.from(row.querySelectorAll<HTMLElement>('.key')).map((key) => {
        const box = key.getBoundingClientRect();
        return { top: Math.round(box.top), right: box.right, width: box.width, height: box.height, label: key.textContent ?? '' };
      });
      const ends = new Map<number, number>();
      for (const key of keys) ends.set(key.top, key.right);
      const last = [...ends.entries()].filter(([, right]) => Math.abs(right - edge) > 1).map(([top]) => `line at ${top}`);
      const small = keys.filter((key) => key.height < 44 || key.width < 24);
      return { row: row.dataset.row ?? '', openLine: last.join(', '), small: small.map((key) => `${key.label} ${key.width.toFixed(0)}x${key.height.toFixed(0)}`).join(', ') };
    }),
  );
}

// The room is a page for a person who is signed in, and a person comes in by an invitation of the owner.
test.beforeAll(async ({ browser }) => {
  await ensureOwner(browser);
});

test('steuerpult_theRoomAsItRendersAndAnswersHonestly', async ({ browser }) => {
  test.setTimeout(180_000);
  ensureProofDirs();

  const context = await newContext(browser);
  const page = await context.newPage();
  const watch = errorWatch();
  watch.attach(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await plugInKey(page);
  await registerWithWord(page, await invitation('Techniker Leitstand', 'technician'));

  // The 3D room as it renders, with the one notice that its panels show sample data
  await page.goto(`${WITH_RULE}/steuerpult`);
  await expect(page.getByRole('heading', { level: 1, name: 'VR-Steuerpult' })).toBeVisible();
  // The title says what the page is, and the line under it says from which width the room stands.
  await expect(page.locator('main .page-subtitle')).toContainText('ab 1200 Pixel Breite');
  await expect(page.locator('.xr-desk p.hinweis[data-mode]')).toHaveAttribute('data-mode', 'preview', {
    timeout: 30_000,
  });
  await expect(page.getByRole('note').filter({ hasText: 'Beispieldaten' })).toBeVisible();
  // The typeface is the self-hosted one: a picture taken with the fallback of the system would show another page.
  const loadedFaces = await page.evaluate(() =>
    Array.from(document.fonts).filter((face) => face.family.includes('IBM Plex') && face.status === 'loaded').length,
  );
  expect(loadedFaces, 'IBM Plex faces loaded').toBeGreaterThanOrEqual(2);
  await shoot(page, VR_DIR, 'steuerpult', ROOM);

  // The lock button sends the chord of the keyboard: the room names the chord and what became of it on the line.
  const canvas = page.locator('.xr-desk-canvas');
  await canvas.scrollIntoViewIfNeeded();
  await expect(page.locator('.desk-transport')).toHaveAttribute('data-status', 'online', { timeout: 30_000 });
  const anchors = await settledAnchors(page, canvas);
  const lock = Object.entries(anchors).find(([id]) => id.endsWith('qa-lock'))?.[1];
  const box = await canvas.boundingBox();
  if (lock === undefined || box === null) {
    throw new Error(`3D room offers no lock anchor (anchors: ${Object.keys(anchors).join(', ')})`);
  }
  await page.mouse.click(box.x + lock.nx * box.width, box.y + lock.ny * box.height);
  await expect(page.getByTestId('xr-last-action')).toContainText('Win+L — gesendet');
  // The pointer rests on a panel that has no control under it: the readout says that, it does not ask for a move.
  await page.mouse.move(box.x + box.width / 2, box.y + box.height * 0.45);
  await expect(page.getByTestId('xr-hover-target')).toHaveText('Keine Taste, kein Befehl unter dem Zeiger');
  // The room paints its pointer as a dot on the panel; moved away, the picture shows the button unobstructed.
  await page.mouse.move(2, 2);
  await expect(page.getByTestId('xr-hover-target')).toHaveText('Nichts — der Mauszeiger steht außerhalb der Tafeln');
  await shoot(page, VR_DIR, 'steuerpult-interaktion', ANSWER, { fold: false });

  // The closer views: the overall view shows that the panels are there, these show what they say. The page says
  // the view before and after the taking: a room built anew in between would show the overall view under the
  // name of a close one, and one such picture was found in a run of the whole suite.
  for (const [label, name] of VIEWS) {
    await page.getByRole('button', { name: label, exact: true }).click();
    await expect(page.getByTestId('xr-last-action')).toContainText(`Kamera-Ansicht: ${label}`);
    await settledAnchors(page, canvas);
    await shoot(page, VR_DIR, name, ROOM, { fold: false });
    await expect(page.getByTestId('xr-last-action')).toContainText(`Kamera-Ansicht: ${label}`);
  }

  // The panel of the desk, keyboard, trackpad and protocol as a webpage. A wide screen starts without it.
  await page.getByRole('button', { name: 'Bedienfeld einblenden' }).click();
  await expect(page.locator('.desk')).toBeVisible();
  // The pad and the protocol stand beside the keyboard: the panel is no taller than the side.
  const wide = await padAgainstKeyboard(page);
  expect(wide.padLeft, 'the pad stands beside the keyboard').toBeGreaterThanOrEqual(wide.keyboardRight);
  // The keyboard has straight edges: every row of it starts at one line and ends at another.
  const edges = await page.evaluate(() =>
    Array.from(document.querySelectorAll<HTMLElement>('.desk-keys > .desk-row'), (row) => {
      const box = row.getBoundingClientRect();
      return { left: box.left, right: box.right };
    }),
  );
  const first = edges[0];
  if (first === undefined) throw new Error('the panel shows no rows of keys');
  for (const { left, right } of edges) {
    expect(Math.abs(left - first.left), `a row of keys that starts at ${left}, not at ${first.left}`).toBeLessThanOrEqual(1);
    expect(Math.abs(right - first.right), `a row of keys that ends at ${right}, not at ${first.right}`).toBeLessThanOrEqual(1);
  }
  await shoot(page, VR_DIR, 'steuerpult-tastatur', PANEL, { fold: false });
  await page.getByRole('button', { name: 'Bedienfeld ausblenden' }).click();
  await expect(page.locator('.desk')).toBeHidden();

  // A phone starts with the panel. The room is not built for it and has no switch there: its writing would be
  // three to five pixels high, and a surface nobody can read is not offered.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await expect(page.locator('.desk')).toBeVisible();
  await expect(page.locator('.xr-desk')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /3D-Raum/ })).toHaveCount(0);
  // The side moves under the keyboard, and the rows of keys are grids: every line ends at the edge of its row.
  const narrow = await padAgainstKeyboard(page);
  expect(narrow.padTop, 'the pad stands under the keyboard').toBeGreaterThanOrEqual(narrow.keyboardBottom);
  for (const { row, openLine, small } of await keyRows(page)) {
    expect(openLine, `${row}: a line of keys that ends before the edge of the row`).toBe('');
    expect(small, `${row}: keys under the smallest target`).toBe('');
  }
  await shoot(page, VR_DIR, 'steuerpult', PANEL);

  // The same for a small laptop window and a tablet in landscape: the room and its switches start at 1200 px;
  // below, the panel is the page and has no switch.
  for (const [width, height] of [[1024, 768], [1199, 800]]) {
    await page.setViewportSize({ width, height });
    await expect(page.locator('.xr-desk')).toHaveCount(0);
    await expect(page.getByRole('button', { name: /3D-Raum|Bedienfeld/ })).toHaveCount(0);
  }
  await page.setViewportSize({ width: 1024, height: 768 });
  await shoot(page, VR_DIR, 'steuerpult-schmal', PANEL, { fold: false });

  // From 1200 px on the room is there, and its switch with it.
  await page.setViewportSize({ width: 1200, height: 800 });
  await expect(page.locator('.xr-desk-canvas')).toBeVisible();
  await expect(page.getByRole('button', { name: '3D-Raum ausblenden' })).toBeVisible();

  await context.close();

  await watch.expectClean();
});
