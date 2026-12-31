import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import {
  WORD,
  WITH_RULE,
  deviceMessage,
  ensureOwner,
  invitation,
  newContext,
  plugInKey,
  registerWithWord,
} from './harness';
import { DASHBOARD_DIR, ensureProofDirs, errorWatch, shoot } from './proof';

test.beforeAll(async ({ browser }) => {
  ensureProofDirs();
  await ensureOwner(browser);
});

test('stage3_enterpriseDashboardRbacAuditAndVisualProof', async ({ browser }) => {
  test.setTimeout(180_000);

  // Seed realistic devices via real device endpoints (kunden zone)
  await deviceMessage('/api/heartbeat', { id: '410200301', uuid: 'c3RhZ2UzLWRldi0x', ver: '1.5.3' }, '203.0.113.41');
  await deviceMessage(
    '/api/sysinfo',
    {
      id: '410200301',
      uuid: 'c3RhZ2UzLWRldi0x',
      hostname: 'BERLIN-CAD-01',
      os: 'Windows 11 Enterprise',
      cpu: 'AMD Ryzen 9',
      memory: '32 GB',
      username: 'm.schulz',
    },
    '203.0.113.41',
  );
  await deviceMessage('/api/heartbeat', { id: '410200302', uuid: 'c3RhZ2UzLWRldi0y', ver: '1.5.3' }, '203.0.113.42');
  await deviceMessage(
    '/api/sysinfo',
    {
      id: '410200302',
      uuid: 'c3RhZ2UzLWRldi0y',
      hostname: 'MUNICH-SRV-02',
      os: 'Ubuntu 24.04 LTS',
      cpu: 'Xeon Silver',
      memory: '64 GB',
      username: 'svc-ops',
    },
    '203.0.113.42',
  );

  const watch = errorWatch();
  const SHELL = ['header', 'aside', 'main h1'];
  const desktop = (page: Page) => page.setViewportSize({ width: 1440, height: 900 });
  const mobile = (page: Page) => page.setViewportSize({ width: 390, height: 844 });

  // 1. Public login page + SSO status endpoint + desktop/mobile screenshots
  const anonCtx = await newContext(browser);
  const anonPage = await anonCtx.newPage();
  watch.attach(anonPage);

  const ssoStatusRes = await anonPage.request.get(`${WITH_RULE}/api/auth/sso/status`);
  expect(ssoStatusRes.status()).toBe(200);
  expect(await ssoStatusRes.json()).toMatchObject({ enabled: false, configured: false });

  await desktop(anonPage);
  await anonPage.goto(`${WITH_RULE}/anmeldung`);
  await expect(anonPage.getByRole('heading', { name: 'Anmeldung' })).toBeVisible();
  await shoot(anonPage, DASHBOARD_DIR, 'anmeldung', ['main h1', 'main button']);
  await mobile(anonPage);
  await shoot(anonPage, DASHBOARD_DIR, 'anmeldung', ['main h1', 'main button']);
  await anonCtx.close();

  // 2. Sign in as Admin with hardware key -> full admin workflow + screenshots
  const adminCtx = await newContext(browser);
  const adminPage = await adminCtx.newPage();
  watch.attach(adminPage);
  await desktop(adminPage);
  await plugInKey(adminPage);
  await registerWithWord(adminPage, await invitation('Admin Leitstand', 'admin'));

  // /geraete: create customer tenant and assign first pending device
  await expect(adminPage.getByRole('heading', { level: 1, name: 'Geräte', exact: true })).toBeVisible();
  await adminPage.getByLabel('Name des Mandanten').fill('Alpenwerk AG');
  await adminPage.getByRole('button', { name: '+ Mandant anlegen' }).click();
  await expect(adminPage.getByText(/Mandant „Alpenwerk AG“ wurde angelegt/)).toBeVisible();

  const row1 = adminPage.locator('tr', { hasText: '410200301' });
  // A waiting device names no tenant until one is chosen: the field asks for the choice.
  await expect(row1.getByRole('combobox', { name: 'Mandant für 410200301' })).toHaveValue('');
  await row1.getByRole('combobox', { name: 'Mandant für 410200301' }).selectOption({ label: 'Alpenwerk AG' });
  await row1.getByRole('button', { name: 'Freigeben', exact: true }).click();
  // The notice names the device by host name and ID, or by ID alone when no name arrived.
  await expect(adminPage.getByText(/Gerät (?:„[^“]+“ \(410200301\)|410200301) wurde zugeordnet und freigegeben \(Protokoll-Eintrag #\d+\)\./)).toBeVisible();

  // Locking cuts the device off from the chain, so the row asks first; "Abbrechen" leaves everything as it was.
  const lock = row1.getByRole('button', { name: 'Sperren', exact: true });
  const question = row1.getByRole('group', { name: 'Bestätigung erforderlich' });
  await lock.click();
  await expect(question).toContainText('410200301');
  await question.getByRole('button', { name: 'Abbrechen' }).click();
  await expect(question).toHaveCount(0);
  await expect(lock).toBeFocused();

  // The answer "Sperren" locks the device; the row then offers "Freigeben", and the focus stands on it.
  await lock.click();
  await question.getByRole('button', { name: 'Sperren', exact: true }).click();
  await expect(adminPage.getByText(/wurde gesperrt \(Protokoll-Eintrag #\d+\)\./)).toBeVisible();
  const unlock = row1.getByRole('button', { name: 'Freigeben', exact: true });
  await expect(unlock).toBeFocused();
  await unlock.click();
  await expect(adminPage.getByText(/wurde freigegeben \(Protokoll-Eintrag #\d+\)\./)).toBeVisible();

  // Capture /geraete desktop + mobile
  await shoot(adminPage, DASHBOARD_DIR, 'geraete', SHELL);
  await mobile(adminPage);
  await shoot(adminPage, DASHBOARD_DIR, 'geraete', SHELL);
  // On a phone the shell leaves the title of the page near the top of the first screen.
  const titleTop = (await adminPage.locator('main h1').first().boundingBox())?.y ?? Number.POSITIVE_INFINITY;
  expect(titleTop).toBeLessThan(260);

  // On a phone the seven ways on stand behind the button "Menü": it names the open page, the list opens with it and
  // closes again after a way was taken.
  const menu = adminPage.getByRole('button', { name: /^Menü/ });
  const wayList = adminPage.getByRole('navigation', { name: 'Hauptnavigation' });
  await expect(menu).toBeVisible();
  await expect(menu).toHaveAttribute('aria-expanded', 'false');
  await expect(menu).toContainText('Geräte');
  await expect(wayList).toBeHidden();
  await menu.click();
  await expect(menu).toHaveAttribute('aria-expanded', 'true');
  await expect(wayList.getByRole('link')).toHaveCount(7);
  await expect(wayList.getByRole('link', { name: 'Geräte' })).toBeVisible();
  await shoot(adminPage, DASHBOARD_DIR, 'geraete-menue', SHELL);
  await wayList.getByRole('link', { name: 'Berichte & Audit-Log' }).click();
  await adminPage.waitForURL('**/audit');
  await expect(adminPage.getByRole('heading', { level: 1, name: 'Audit-Log' })).toBeVisible();
  await expect(adminPage.getByRole('button', { name: /^Menü/ })).toHaveAttribute('aria-expanded', 'false');
  await expect(adminPage.getByRole('button', { name: /^Menü/ })).toContainText('Audit-Log');

  // /benutzer: invite an Auditor via UI and capture the setup word
  await desktop(adminPage);
  await adminPage.goto(`${WITH_RULE}/benutzer`);
  await expect(adminPage.getByRole('heading', { level: 1, name: 'Benutzer & Rollen' })).toBeVisible();
  await adminPage.locator('#invite-name').fill('Prüfer Leitstand');
  await adminPage.locator('#invite-role').selectOption('auditor');
  await adminPage.getByRole('button', { name: '+ Einladung erstellen' }).click();
  const secretWordEl = adminPage.locator('.secret-word');
  await expect(secretWordEl).toBeVisible();
  const auditorWord = (await secretWordEl.textContent())?.trim() ?? '';
  expect(auditorWord).toMatch(WORD);

  // The invitation with its setup word, right after it was made, on desktop and on a phone.
  await shoot(adminPage, DASHBOARD_DIR, 'benutzer-einladung', SHELL);
  await mobile(adminPage);
  await shoot(adminPage, DASHBOARD_DIR, 'benutzer-einladung', SHELL);
  await desktop(adminPage);

  // /audit: run integrity check + capture desktop, mobile and the empty result of a filter that matches nothing
  await desktop(adminPage);
  await adminPage.goto(`${WITH_RULE}/audit`);
  await expect(adminPage.getByRole('heading', { level: 1, name: 'Audit-Log' })).toBeVisible();
  await adminPage.getByRole('button', { name: 'Integrität prüfen' }).click();
  await expect(adminPage.getByText(/Ein Anker, der Einträge sichert, fehlt noch\./)).toBeVisible();
  await shoot(adminPage, DASHBOARD_DIR, 'audit', SHELL);

  // A long page scrolls under its head and its navigation: both stay in view, the list with the air of the sidebar
  // above the head.
  await adminPage.evaluate(() => window.scrollTo(0, 1400));
  await expect
    .poll(async () => Math.round((await adminPage.locator('header').boundingBox())?.y ?? -1))
    .toBe(0);
  const headBox = await adminPage.locator('header').boundingBox();
  const listBox = await adminPage.getByRole('navigation', { name: 'Hauptnavigation' }).boundingBox();
  if (headBox === null || listBox === null) throw new Error('the head or the navigation has no box');
  expect(Math.round(listBox.y - (headBox.y + headBox.height))).toBe(20);
  await adminPage.screenshot({ path: join(DASHBOARD_DIR, 'audit-viewport-scroll-1440x900.png') });
  await adminPage.evaluate(() => window.scrollTo(0, 0));

  await mobile(adminPage);
  await shoot(adminPage, DASHBOARD_DIR, 'audit', SHELL);

  // The filter of the audit log stands behind its own button on a phone, where the form would push the entries off
  // the first screen; the button opens it.
  await adminPage.getByRole('button', { name: 'Filter anzeigen' }).click();
  await expect(adminPage.getByRole('button', { name: 'Filter verbergen' })).toBeVisible();
  await expect(adminPage.locator('#audit-filter-fields')).toBeVisible();
  await shoot(adminPage, DASHBOARD_DIR, 'audit-filter', SHELL);
  await desktop(adminPage);
  await adminPage.getByLabel('Volltext / Hash').fill('ffffffffffffffff');
  await adminPage.getByRole('button', { name: 'Filtern' }).click();
  await expect(adminPage.getByText(/Einträge \(0 angezeigt, 0 passend\)/)).toBeVisible();
  await shoot(adminPage, DASHBOARD_DIR, 'audit-leer', SHELL, { fold: false });

  // /server: verify zones, SSO status, customer package info + capture desktop + mobile
  await adminPage.goto(`${WITH_RULE}/server`);
  await expect(adminPage.getByRole('heading', { level: 1, name: 'Server & Pakete' })).toBeVisible();
  await expect(adminPage.getByText('Kunden-Zone (hbbs / hbbr)')).toBeVisible();
  await expect(adminPage.getByText('RustDesk-Kundenpaket-Win-Linux-1.5.3.zip')).toBeVisible();
  await shoot(adminPage, DASHBOARD_DIR, 'server', SHELL);
  // The widest layout there is: the strip stays at its 77rem, the cards stand in two columns.
  await adminPage.setViewportSize({ width: 1920, height: 1080 });
  await shoot(adminPage, DASHBOARD_DIR, 'server-breit', SHELL);
  await mobile(adminPage);
  await shoot(adminPage, DASHBOARD_DIR, 'server', SHELL);

  // The page of an unknown address, signed in (the viewport is still the narrow one)
  watch.expectedStatuses.push(404);
  const missing = await adminPage.goto(`${WITH_RULE}/kein-solcher-pfad`);
  expect(missing?.status()).toBe(404);
  await expect(adminPage.getByRole('heading', { name: 'Seite nicht gefunden' })).toBeVisible();
  // The page names the address that failed, the way it was asked for. Signed in: the way back is the overview,
  // and the sign-in is not offered again.
  await expect(adminPage.locator('main code')).toHaveText('/kein-solcher-pfad');
  await expect(adminPage.getByRole('link', { name: 'Zur Übersicht' })).toBeVisible();
  await expect(adminPage.getByRole('link', { name: 'Zur Anmeldung' })).toHaveCount(0);
  await shoot(adminPage, DASHBOARD_DIR, 'seite-404', ['main h1', 'main a', 'main code']);
  await desktop(adminPage);
  await shoot(adminPage, DASHBOARD_DIR, 'seite-404', ['main h1', 'main a', 'main code']);
  watch.expectedStatuses.pop();

  // 3. Register and sign in as Auditor -> verify strict Read-Only + allowed audited CSV export
  const auditorCtx = await newContext(browser);
  const auditorPage = await auditorCtx.newPage();
  watch.attach(auditorPage);
  await desktop(auditorPage);
  await plugInKey(auditorPage);
  await registerWithWord(auditorPage, auditorWord);

  // The list of accounts as it is once the invited person is registered, seen by the admin: desktop and phone.
  // Taken right after the invitation, it showed the new account as invited without a passkey next to a line
  // that said it was signed in.
  await desktop(adminPage);
  await adminPage.goto(`${WITH_RULE}/benutzer`);
  await expect(adminPage.getByText('Prüfer Leitstand').first()).toBeVisible();
  await shoot(adminPage, DASHBOARD_DIR, 'benutzer', SHELL);
  await mobile(adminPage);
  await shoot(adminPage, DASHBOARD_DIR, 'benutzer', SHELL);
  await adminCtx.close();

  // The line names the person; the chip next to it carries the role and the read-only mark.
  await expect(auditorPage.getByText('Angemeldet als Prüfer Leitstand')).toBeVisible();
  await expect(auditorPage.locator('.studio-userbar .pill')).toHaveText('Auditor · Nur Lesen');
  await expect(auditorPage.getByText(/Schreibgeschützte Ansicht/)).toBeVisible();
  await shoot(auditorPage, DASHBOARD_DIR, 'geraete-leser', SHELL, { fold: false });

  // Auditor attempting admin mutations must receive 403
  watch.expectedStatuses.push(403);
  const mutateDeviceStatus = await auditorPage.evaluate(async () => {
    const res = await fetch('/api/admin/devices', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'create_tenant', name: 'Verboten GmbH' }),
    });
    return res.status;
  });
  expect(mutateDeviceStatus).toBe(403);

  const mutateUserStatus = await auditorPage.evaluate(async () => {
    const res = await fetch('/api/admin/users', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'invite', name: 'Verboten', role: 'admin' }),
    });
    return res.status;
  });
  watch.expectedStatuses.pop();
  expect(mutateUserStatus).toBe(403);

  // Auditor CAN export audit CSV and export is written to ledger_entry
  await auditorPage.goto(`${WITH_RULE}/audit`);
  const exportResult = await auditorPage.evaluate(async () => {
    const res = await fetch('/api/admin/audit/export', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ format: 'csv' }),
    });
    return {
      status: res.status,
      seq: res.headers.get('x-audit-export-seq'),
      text: await res.text(),
    };
  });
  expect(exportResult.status).toBe(200);
  expect(Number(exportResult.seq)).toBeGreaterThan(0);
  expect(exportResult.text).toContain('device_assign');
  await auditorCtx.close();

  await watch.expectClean();
});
