import { expect, test } from '@playwright/test';
import { OWNER_NAME, WORD, WITH_RULE, asApp, cli, invitation, newContext, plugInKey, registerWithWord } from './harness';

// If 05-steuerpult runs on its own without 01-einrichtung before it, bootstrap and activate the owner once.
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

test('steuerpult_requiresASession', async ({ browser }) => {
  // A fresh context has no session: the desk stands behind the sign-in like every page.
  const context = await newContext(browser);
  const page = await context.newPage();
  await page.goto(`${WITH_RULE}/steuerpult`);
  await page.waitForURL('**/anmeldung');
});

test('steuerpult_sendsCommandsFromTheDesk', async ({ browser }) => {
  const context = await newContext(browser);
  const page = await context.newPage();
  await plugInKey(page);
  await registerWithWord(page, await invitation('Techniker Steuerpult', 'technician'));
  await page.goto(`${WITH_RULE}/steuerpult`);

  // On a wide screen the panel of the desk starts folded: the page shows its switch and no panel.
  const desk = page.locator('.desk');
  await expect(desk).toBeHidden();
  await page.getByRole('button', { name: 'Bedienfeld einblenden' }).click();
  await expect(desk).toBeVisible();

  const log = page.getByRole('log');

  // The protocol starts empty and says so. The line is not a line of the list, and the button has nothing to clear.
  const empty = page.getByText('Noch kein Protokolleintrag', { exact: true });
  const erase = page.getByRole('button', { name: 'Protokoll leeren', exact: true });
  await expect(empty).toBeVisible();
  await expect(erase).toBeDisabled();

  // A character key of the German layout, then the one-shot shift that writes it in capitals and lets go.
  await page.getByRole('button', { name: 'ü', exact: true }).click();
  await expect(log).toContainText('Taste: ü');
  await expect(empty).toHaveCount(0);
  await expect(erase).toBeEnabled();
  await page.getByRole('button', { name: 'Umschalt', exact: true }).click();
  await page.getByRole('button', { name: 'A', exact: true }).click();
  await expect(log).toContainText('Taste: A');

  // The chord a remote Windows asks for, and the screen of the far machine.
  await page.getByRole('button', { name: 'Strg+Alt+Entf' }).click();
  await expect(log).toContainText('Kürzel: Strg+Alt+Entf');
  await page.getByRole('button', { name: 'Monitor 3' }).click();
  await expect(log).toContainText('Monitor 3 gewählt');
  await expect(page.getByRole('button', { name: 'Monitor 3' })).toHaveAttribute('aria-pressed', 'true');

  // A drag over the trackpad moves the pointer of the far machine in relative steps.
  const pad = page.locator('.desk-pad');
  // The pad sits below the first screen of this window; the mouse works in screen coordinates, so bring it up first.
  await pad.scrollIntoViewIfNeeded();
  const box = await pad.boundingBox();
  if (box === null) throw new Error('the trackpad has no box');
  const middle = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  await page.mouse.move(middle.x, middle.y);
  await page.mouse.down();
  await page.mouse.move(middle.x + 20, middle.y + 15, { steps: 2 });
  await page.mouse.move(middle.x + 40, middle.y + 30, { steps: 2 });
  await page.mouse.up();
  await expect(log).toContainText('Maus bewegt');

  // The picture is an artefact of the run: it shows the newest lines of the protocol, not the oldest.
  await log.evaluate((element) => {
    element.scrollTop = element.scrollHeight;
  });
  await page.screenshot({ path: 'test-results/steuerpult-desk.png', fullPage: true });

  // Clearing the protocol asks first: the first click only swaps the buttons, the lines stay.
  const written = await log.locator('li').count();
  await erase.click();
  await expect(page.getByRole('button', { name: 'Protokoll wirklich leeren' })).toBeVisible();
  await expect(log.locator('li')).toHaveCount(written);
  await page.getByRole('button', { name: 'Protokoll behalten' }).click();
  await expect(log.locator('li')).toHaveCount(written);
  await erase.click();
  await page.getByRole('button', { name: 'Protokoll wirklich leeren' }).click();
  await expect(log.locator('li')).toHaveCount(0);
  await expect(empty).toBeVisible();
  await expect(erase).toBeDisabled();
});
