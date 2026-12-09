import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import { OWNER_NAME, WORD, WITH_RULE, cli, deviceMessage, newContext, plugInKey } from './harness';
import { assertCleanLayout, errorWatch } from './proof';

// The pictures under docs/showcase/ come from this file. They are not part of the check that CI runs: the
// console has to be built first (`npm run build`) and the run takes a minute. Start it with
//   SHOWCASE=1 npx playwright test e2e/10-showcase.spec.ts
const SHOWCASE = process.env.SHOWCASE === '1';
const OUT = join(fileURLToPath(new URL('../../docs/showcase/screenshots', import.meta.url)));

const WIDE = { width: 1440, height: 900 };
const LAPTOP = { width: 1280, height: 800 };
// The width of a phone that the layout answers for. The fleet is read on the way, not only at the desk.
const PHONE = { width: 390, height: 844 };

// The style sheets keep every page inside the window; the reader of a picture sees the same page, so the same
// rule is checked here before a picture is written.
const SHELL = ['header', 'aside', 'main h1'];

async function capture(page: Page, name: string, viewport = WIDE): Promise<void> {
  await page.setViewportSize(viewport);
  // The self-hosted typeface swaps in once loaded; a picture taken earlier shows the fallback font.
  await page.evaluate(async () => {
    await document.fonts.ready;
  });
  await page.evaluate(() => window.scrollTo(0, 0));
  await assertCleanLayout(page, SHELL, name);
  await page.screenshot({ path: join(OUT, `${name}.png`) });
}

// Devices as the RustDesk client reports them to the device interface. The identifiers are made up; the
// addresses come from the documentation range of RFC 5737 and name no machine.
const DEVICES = [
  { id: '410200301', uuid: 'c2hvdy1kZXYtMQ', hostname: 'BERLIN-CAD-01', os: 'Windows 11 Enterprise', cpu: 'AMD Ryzen 9 7900', memory: '32 GB', username: 'm.schulz' },
  { id: '410200302', uuid: 'c2hvdy1kZXYtMg', hostname: 'MUNICH-SRV-02', os: 'Ubuntu 24.04 LTS', cpu: 'Xeon Silver 4310', memory: '64 GB', username: 'svc-ops' },
  { id: '410200303', uuid: 'c2hvdy1kZXYtMw', hostname: 'HAMBURG-EMP-07', os: 'Windows 10 Pro', cpu: 'Intel Core i5', memory: '16 GB', username: 'a.weber' },
  { id: '410200304', uuid: 'c2hvdy1kZXYtNA', hostname: 'KOELN-FILE-03', os: 'Debian 12', cpu: 'AMD EPYC 7313', memory: '128 GB', username: 'svc-file' },
];

test.skip(!SHOWCASE, 'only for the pictures of docs/showcase (SHOWCASE=1)');

test('showcase_capture', async ({ browser }) => {
  test.setTimeout(240_000);
  mkdirSync(OUT, { recursive: true });

  for (const [index, device] of DEVICES.entries()) {
    const address = `203.0.113.${41 + index}`;
    await deviceMessage('/api/heartbeat', { id: device.id, uuid: device.uuid, ver: '1.5.3' }, address);
    await deviceMessage(
      '/api/sysinfo',
      { id: device.id, uuid: device.uuid, hostname: device.hostname, os: device.os, cpu: device.cpu, memory: device.memory, username: device.username },
      address,
    );
  }

  const watch = errorWatch();

  // 1. The way in, without signing in: the one page every reader of the picture may open.
  const guestContext = await newContext(browser);
  const guest = await guestContext.newPage();
  watch.attach(guest);
  await guest.goto(`${WITH_RULE}/anmeldung`);
  await expect(guest.getByRole('button', { name: 'Mit Passkey anmelden' })).toBeVisible();
  await capture(guest, '01-anmeldung');
  await guestContext.close();

  // 2. The first setup: the word the command line printed, entered once.
  const boot = await cli('person', 'bootstrap', '--name', OWNER_NAME);
  const word = WORD.exec(boot.stdout)?.[0];
  if (boot.code !== 0 || !word) throw new Error(`no owner bootstrap word: ${boot.stderr}`);

  const context = await newContext(browser);
  const page = await context.newPage();
  watch.attach(page);
  await plugInKey(page);
  await page.goto(`${WITH_RULE}/einrichtung`);
  await page.getByLabel('Einrichtungswort').waitFor();
  await capture(page, '02-einrichtung');

  // The key is created in this context, so the session that follows belongs to it.
  await page.getByLabel('Einrichtungswort').fill(word);
  await page.getByRole('button', { name: 'Passkey anlegen' }).click();

  // 3. The recovery codes: shown once, right after the key exists.
  await page.getByRole('heading', { name: 'Wiederherstellungscodes' }).waitFor();
  await capture(page, '03-wiederherstellungscodes');

  await page.getByRole('link', { name: 'Weiter zu den Geräten' }).click();
  await page.waitForURL('**/geraete');

  // 4. The device list with the devices just reported.
  await expect(page.getByRole('heading', { level: 1, name: 'Geräte', exact: true })).toBeVisible();
  await capture(page, '04-geraete');

  // 5. The audit ledger.
  await page.goto(`${WITH_RULE}/audit`);
  await page.getByRole('heading', { level: 1 }).first().waitFor();
  await capture(page, '05-audit');

  // 6. People and roles.
  await page.goto(`${WITH_RULE}/benutzer`);
  await page.getByRole('heading', { level: 1 }).first().waitFor();
  await capture(page, '06-benutzer');

  // 7. The server: keys, anchors and the state of the chain.
  await page.goto(`${WITH_RULE}/server`);
  await page.getByRole('heading', { level: 1 }).first().waitFor();
  await capture(page, '07-server');

  // 8. The VR control desk.
  await page.goto(`${WITH_RULE}/steuerpult`);
  await page.getByRole('heading', { level: 1 }).first().waitFor();
  await page.waitForTimeout(1500);
  await capture(page, '08-steuerpult');

  // 9. The device list on a laptop-sized window: the pictures are read on a page that is narrower.
  await page.goto(`${WITH_RULE}/geraete`);
  await page.getByRole('heading', { level: 1, name: 'Geräte', exact: true }).waitFor();
  await capture(page, '09-geraete-1280x800', LAPTOP);

  // 10. The same three pages on a phone: the fleet is read on the way, not only at the desk. The room of the
  // control desk needs 1200 px, so on a phone the page shows its panel alone.
  await page.goto(`${WITH_RULE}/geraete`);
  await page.getByRole('heading', { level: 1, name: 'Geräte', exact: true }).waitFor();
  await capture(page, '10-geraete-390x844', PHONE);

  await page.goto(`${WITH_RULE}/audit`);
  await page.getByRole('heading', { level: 1 }).first().waitFor();
  await capture(page, '11-audit-390x844', PHONE);

  await page.goto(`${WITH_RULE}/steuerpult`);
  await page.getByRole('heading', { level: 1, name: 'VR-Steuerpult' }).waitFor();
  await expect(page.locator('.xr-desk')).toHaveCount(0);
  await capture(page, '12-steuerpult-390x844', PHONE);

  await watch.expectClean();
  await context.close();
});
