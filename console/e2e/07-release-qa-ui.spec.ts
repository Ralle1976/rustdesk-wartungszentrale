import { expect, test, type Page } from '@playwright/test';
import { OWNER_NAME, WORD, WITH_RULE, asApp, cli, invitation, logOf, newContext, plugInKey, registerWithWord } from './harness';

// Ensure an owner exists if this spec runs standalone.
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

async function assertNoHorizontalOverflowOrOverlap(page: Page, selectors: string[]) {
  const layout = await page.evaluate((sels) => {
    const doc = document.documentElement;
    const overflowX = doc.scrollWidth > doc.clientWidth;
    const boxes = sels.map((sel) => {
      const el = document.querySelector(sel);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { sel, left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height };
    }).filter((b): b is NonNullable<typeof b> => b !== null && b.width > 0 && b.height > 0);

    const overlaps: string[] = [];
    for (let i = 0; i < boxes.length; i += 1) {
      for (let j = i + 1; j < boxes.length; j += 1) {
        const a = boxes[i];
        const b = boxes[j];
        const interX = Math.min(a.right, b.right) - Math.max(a.left, b.left);
        const interY = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
        if (interX > 2 && interY > 2) {
          overlaps.push(`${a.sel} overlaps ${b.sel}`);
        }
      }
    }
    return { overflowX, scrollWidth: doc.scrollWidth, clientWidth: doc.clientWidth, overlaps };
  }, selectors);

  expect(layout.overflowX, `Horizontal overflow: ${layout.scrollWidth} > ${layout.clientWidth}`).toBe(false);
  expect(layout.overlaps, `Layout overlaps: ${layout.overlaps.join('; ')}`).toEqual([]);
}

test('releaseQA_uiHasZeroConsoleErrorsAndZeroLayoutOverlap', async ({ browser }) => {
  const context = await newContext(browser);
  const page = await context.newPage();
  const consoleErrors: string[] = [];
  const cspErrors: string[] = [];
  const server500s: string[] = [];
  const pageErrors: string[] = [];
  let allow404 = false;
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      const text = msg.text();
      if (text.includes('Content Security Policy')) cspErrors.push(text);
      if (allow404 && text.includes('status of 404')) return;
      consoleErrors.push(text);
    }
  });
  page.on('response', async (res) => {
    if (res.status() >= 500) {
      let body = '';
      try { body = (await res.text()).slice(0, 300); } catch {}
      server500s.push(`${res.status()} ${res.url()} -> ${body}`);
    }
  });
  page.on('pageerror', (err) => pageErrors.push(err.message));

  // 1. Public login page
  await page.goto(`${WITH_RULE}/anmeldung`);
  await expect(page.getByRole('heading', { name: 'Anmeldung' })).toBeVisible();
  await assertNoHorizontalOverflowOrOverlap(page, ['header', 'main h1', 'main button']);
  await page.screenshot({ path: 'test-results/qa-anmeldung.png', fullPage: true });

  // 2. German 404 page (dynamic so CSP nonce matches, zero CSP violations)
  allow404 = true;
  const res404 = await page.goto(`${WITH_RULE}/diese-seite-gibt-es-nicht`);
  allow404 = false;
  expect(res404?.status()).toBe(404);
  await expect(page.getByRole('heading', { name: 'Seite nicht gefunden' })).toBeVisible();
  // The page names the address that failed, the way it was asked for.
  await expect(page.locator('main code')).toHaveText('/diese-seite-gibt-es-nicht');
  // Without a session there is one way on: the overview would only send this visitor to the sign-in.
  await expect(page.getByRole('link', { name: 'Zur Anmeldung' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Zur Übersicht' })).toHaveCount(0);
  await assertNoHorizontalOverflowOrOverlap(page, ['main h1', 'main a', 'main code']);
  await page.screenshot({ path: 'test-results/qa-404.png', fullPage: true });

  // 3. Authenticated Steuerpult: panel of the desk, then the 3D room
  await plugInKey(page);
  await registerWithWord(page, await invitation('Techniker QA', 'technician'));
  await page.goto(`${WITH_RULE}/steuerpult`);
  await expect(page.getByRole('heading', { name: 'VR-Steuerpult' })).toBeVisible();
  await expect(page.getByRole('status')).toHaveAttribute('data-status', 'online');

  // A wide screen starts with the room and without the panel of the desk.
  await expect(page.locator('.xr-desk-canvas')).toBeVisible();
  await page.getByRole('button', { name: 'Bedienfeld einblenden' }).click();
  await expect(page.locator('.desk')).toBeVisible();
  await assertNoHorizontalOverflowOrOverlap(page, ['.desk-transport', '.desk .desk-pad', '.desk .desk-log']);

  // Fold the panel away again, then switch the room off and on: both regions stay unobscured.
  await page.getByRole('button', { name: 'Bedienfeld ausblenden' }).click();
  await expect(page.locator('.desk')).toBeHidden();
  await page.getByRole('button', { name: '3D-Raum ausblenden' }).click();
  await expect(page.locator('.xr-desk-canvas')).toBeHidden();
  await page.getByRole('button', { name: '3D-Raum einblenden' }).click();
  await expect(page.locator('.xr-desk-canvas')).toBeVisible();
  await assertNoHorizontalOverflowOrOverlap(page, ['header', '.desk-transport', '.xr-desk-canvas', '.xr-desk .hinweis']);
  await page.screenshot({ path: 'test-results/qa-steuerpult-xr.png', fullPage: true });

  const serverLog = server500s.length > 0 ? await logOf(3100) : '';
  expect(server500s, `500 responses: ${server500s.join('; ')}\nServer log:\n${serverLog}`).toEqual([]);
  expect(cspErrors, `CSP errors: ${cspErrors.join('; ')}`).toEqual([]);
  expect(consoleErrors, `Console errors: ${consoleErrors.join('; ')}`).toEqual([]);
  expect(pageErrors, `Page errors: ${pageErrors.join('; ')}`).toEqual([]);
});
