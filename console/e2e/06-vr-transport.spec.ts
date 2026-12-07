import { expect, test, type Page } from '@playwright/test';
import {
  GATEWAY_URL,
  OWNER_NAME,
  WORD,
  WITH_RULE,
  asApp,
  cli,
  invitation,
  newContext,
  plugInKey,
  readFrames,
  registerWithWord,
} from './harness';
import { VR_DIR, ensureProofDirs, settledAnchors, shoot } from './proof';

// If 06-vr-transport runs on its own without 01-einrichtung before it, bootstrap and activate the owner once.
test.beforeAll(async ({ browser }) => {
  const { rows } = await asApp((client) => client.query("SELECT 1 FROM person WHERE role = 'owner'"));
  if (rows.length > 0) return;
  const boot = await cli('person', 'bootstrap', '--name', OWNER_NAME);
  const word = WORD.exec(boot.stdout)?.[0];
  if (boot.code !== 0 || !word) throw new Error(`no owner bootstrap word: ${boot.stderr}`);
  const context = await newContext(browser);
  const page = await context.newPage();
  await page.goto(`${WITH_RULE}/einrichtung`);
  await plugInKey(page);
  await page.getByLabel('Einrichtungswort').fill(word);
  await page.getByRole('button', { name: 'Passkey anlegen' }).click();
  await page.getByRole('link', { name: 'Weiter zu den Geräten' }).click();
  await page.waitForURL('**/geraete');
  await context.close();
});

// The colours of a picture, read back through the browser: the file of the screenshot goes into the page as an
// image, and the page counts the colours it sees.
const countColours = async (page: Page, shot: Buffer, greenish: boolean): Promise<number> =>
  page.evaluate(async ({ source, greenish }) => {
    const image = new Image();
    image.src = source;
    await image.decode();
    const copy = document.createElement('canvas');
    copy.width = image.width;
    copy.height = image.height;
    const context = copy.getContext('2d');
    if (context === null) return 0;
    context.drawImage(image, 0, 0);
    const data = context.getImageData(0, 0, copy.width, copy.height).data;
    const colours = new Set<string>();
    let green = 0;
    for (let index = 0; index < data.length; index += 4) {
      const [red, greenChannel, blue] = [data[index] ?? 0, data[index + 1] ?? 0, data[index + 2] ?? 0];
      colours.add(`${red},${greenChannel},${blue}`);
      // The colour of the screen the desk has chosen.
      if (greenish && greenChannel > 90 && greenChannel > red * 1.4 && greenChannel > blue * 1.15) green += 1;
    }
    return greenish ? green : colours.size;
  }, { source: `data:image/png;base64,${shot.toString('base64')}`, greenish });

const distinctColours = async (page: Page, shot: Buffer): Promise<number> => countColours(page, shot, false);

test('theDesk_sendsItsCommandsToTheGateway', async ({ browser }) => {
  const context = await newContext(browser);
  const page = await context.newPage();
  await plugInKey(page);
  await registerWithWord(page, await invitation('Techniker Transport', 'technician'));
  await page.goto(`${WITH_RULE}/steuerpult`);

  // The line to the far machine comes up on its own, and the bar says so.
  const bar = page.getByRole('status');
  await expect(bar).toHaveAttribute('data-status', 'online');
  await expect(bar).toContainText('Verbunden');
  // The page of a technician carries the address of the gateway: the test of the reader below looks for exactly this.
  expect((await page.content()).includes(GATEWAY_URL)).toBe(true);
  // A button that could do nothing is switched off: while the line is up there is nothing to open.
  await expect(page.getByRole('button', { name: 'Verbinden', exact: true })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Trennen', exact: true })).toBeEnabled();

  await page.getByRole('button', { name: 'Bedienfeld einblenden' }).click();

  // A character of the German layout goes out as the character of the peer.
  await page.getByRole('button', { name: 'ü', exact: true }).click();
  // The chord of the system goes out as the one key of the protocol that Windows knows.
  await page.getByRole('button', { name: 'Strg+Alt+Entf' }).click();
  // The screen of the far machine goes out as the switch of the display.
  await page.getByRole('button', { name: 'Monitor 3' }).click();

  await expect.poll(async () => (await readFrames()).length, { timeout: 10_000 }).toBeGreaterThanOrEqual(3);
  const frames = (await readFrames()).map((frame) => JSON.parse(frame) as {
    messageType: string;
    keyEvent?: { unicode?: number; controlKey?: string };
    misc?: { switchDisplay?: { display?: number } };
  });

  expect(frames.some((frame) => frame.keyEvent?.unicode === 252)).toBe(true);
  expect(frames.some((frame) => frame.keyEvent?.controlKey === 'CtrlAltDel')).toBe(true);
  expect(frames.some((frame) => frame.misc?.switchDisplay?.display === 3)).toBe(true);

  // The bar tells the truth about the work it did.
  await expect(bar).toContainText('Gesendet');

  // The picture of the whole page, with the panel of the desk in it.
  await page.screenshot({ path: 'test-results/vr-steuerpult.png', fullPage: true });

  // The bar on its own: the panel of the desk is folded away, so it is not in the picture of the bar.
  await page.getByRole('button', { name: 'Bedienfeld ausblenden' }).click();
  await expect(bar).toContainText('Gesendet 3');
  await bar.screenshot({ path: 'test-results/vr-transport-bar.png' });

  // After "Trennen" the line is down: the button that cut it has nothing more to cut, and the one that opens it
  // is back and brings the line up again.
  await page.getByRole('button', { name: 'Trennen', exact: true }).click();
  await expect(bar).toHaveAttribute('data-status', 'offline');
  await expect(bar).toContainText('Getrennt');
  await expect(page.getByRole('button', { name: 'Trennen', exact: true })).toBeDisabled();
  await page.getByRole('button', { name: 'Verbinden', exact: true }).click();
  await expect(bar).toHaveAttribute('data-status', 'online');
  await expect(page.getByRole('button', { name: 'Verbinden', exact: true })).toBeDisabled();
});

test('theRoom_showsTheDeskAsACurvedPanel', async ({ browser }) => {
  const context = await newContext(browser);
  const page = await context.newPage();
  await plugInKey(page);
  await registerWithWord(page, await invitation('Techniker Raum', 'technician'));
  await page.goto(`${WITH_RULE}/steuerpult`);

  // The desk works, so the panel shows what the desk shows.
  await page.getByRole('button', { name: 'Bedienfeld einblenden' }).click();
  await page.getByRole('button', { name: 'ü', exact: true }).click();
  await page.getByRole('button', { name: 'Monitor 2' }).click();
  // The panel of the desk goes away, so it is not in the picture of the room.
  await page.getByRole('button', { name: 'Bedienfeld ausblenden' }).click();

  // The room is there from the start on a wide screen; its switch takes it away and brings it back alone.
  const room = page.locator('.xr-desk');
  await expect(room).toBeVisible();
  await page.getByRole('button', { name: '3D-Raum ausblenden' }).click();
  await expect(room).toBeHidden();
  await page.getByRole('button', { name: '3D-Raum einblenden' }).click();
  await expect(room).toBeVisible();
  await expect(room.locator('.hinweis[data-mode]')).toHaveAttribute('data-mode', 'preview');

  const canvas = room.locator('canvas');
  await expect(canvas).toBeVisible();

  // The panel is drawn: the picture has more than one colour in it.
  const shot = await canvas.screenshot({ path: 'test-results/vr-room-preview.png' });
  expect(await distinctColours(page, shot)).toBeGreaterThan(5);

  // The picture is alive: it shows the screen the desk has chosen, in the colour of a pressed button.
  expect(await countColours(page, shot, true)).toBeGreaterThan(30);

  // The bend of the panel is a setting of its own.
  const bend = room.getByRole('button', { name: 'Krümmung +' });
  await bend.click();
  await bend.click();
  await expect(room).toContainText('Krümmung 5');
  const bent = await canvas.screenshot();
  expect(await distinctColours(page, bent)).toBeGreaterThan(5);

  // The reset of the view puts the panel back to the middle.
  await room.getByRole('button', { name: 'Ansicht zurücksetzen' }).click();
  await expect(room).toContainText('Krümmung 3');

  // Without a headset the room says so and stays a preview.
  await room.getByRole('button', { name: 'Ins Headset' }).click();
  await expect(room.locator('.hinweis[data-mode]')).toHaveAttribute('data-mode', 'no-xr');

  await room.screenshot({ path: 'test-results/vr-room.png' });
});

test('aReader_looksIntoTheRoomAndSendsNothing', async ({ browser }) => {
  test.setTimeout(120_000);
  ensureProofDirs();

  const context = await newContext(browser);
  const page = await context.newPage();
  const sockets: string[] = [];
  page.on('websocket', (socket) => sockets.push(socket.url()));
  await page.setViewportSize({ width: 1440, height: 900 });
  await plugInKey(page);
  await registerWithWord(page, await invitation('Leserin Leitstand', 'observer'));
  await page.goto(`${WITH_RULE}/steuerpult`);

  // The role matrix gives a reader "Lesen" here: the room is there to look at, the line to the far machine is not.
  const bar = page.getByRole('status');
  await expect(bar).toHaveAttribute('data-status', 'readonly');
  await expect(bar).toContainText('Nur lesen');
  await expect(page.getByRole('button', { name: 'Bedienfeld einblenden' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Verbinden', exact: true })).toHaveCount(0);
  // The page says the same under its title, before a person looks for a control that is not there.
  await expect(page.locator('main .page-subtitle')).toContainText('Ihre Rolle darf nicht fernsteuern');

  // The address of the gateway stays on the server: neither the page nor a socket of this browser carries it.
  expect((await page.content()).includes(GATEWAY_URL)).toBe(false);
  await expect(page.locator('.xr-desk p.hinweis[data-mode]')).toHaveAttribute('data-mode', 'preview', {
    timeout: 30_000,
  });
  await expect(page.getByRole('note').filter({ hasText: 'Ihre Rolle darf nicht fernsteuern' })).toBeVisible();

  // A command from the room is refused and said to be refused: nothing reaches the gateway. The chord is the first
  // quick command of the panel and one of the anchors the room reports.
  const before = (await readFrames()).length;
  const canvas = page.locator('.xr-desk-canvas');
  const anchors = await settledAnchors(page, canvas);
  const chord = anchors['right-qa-ctrl-alt-del'];
  const box = await canvas.boundingBox();
  if (chord === undefined || box === null) {
    throw new Error(`3D room offers no anchor for the chord (anchors: ${Object.keys(anchors).join(', ')})`);
  }
  await page.mouse.click(box.x + chord.nx * box.width, box.y + chord.ny * box.height);
  await expect(page.getByTestId('xr-last-action')).toContainText('nicht ausgeführt: Ihre Rolle darf nicht fernsteuern');
  await page.waitForTimeout(500);
  expect((await readFrames()).length).toBe(before);
  expect(sockets.filter((url) => url.startsWith(GATEWAY_URL))).toEqual([]);

  await page.mouse.move(2, 2);
  await shoot(page, VR_DIR, 'steuerpult-nur-lesen', ['.desk-transport', '.xr-desk-canvas', '[data-testid="xr-last-action"]'], {
    fold: false,
  });
  await context.close();
});
