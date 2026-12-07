import { expect, test } from '@playwright/test';
import { CODE, OWNER_NAME, WORD, WITH_RULE, WITHOUT_RULE, asOwner, cli, invitation, logOf, newContext, plugInKey, plugInSyncingKey, registerWithWord } from './harness';

// The owner exists once in a database, and the recovery needs a code of the setup: the tests of this file depend on
// one another and run in order.
test.describe.configure({ mode: 'serial' });

let codes: string[] = [];

test('einrichtung_theFirstOwnerRegistersWithAHardwareKey', async ({ page }) => {
  const boot = await cli('person', 'bootstrap', '--name', OWNER_NAME);
  expect([boot.code, boot.stderr]).toEqual([0, '']);
  const word = WORD.exec(boot.stdout)?.[0] ?? '';
  expect(word).not.toBe('');
  await page.goto(`${WITH_RULE}/einrichtung`);
  await plugInKey(page);
  await page.getByLabel('Einrichtungswort').fill(word);
  await page.getByRole('button', { name: 'Passkey anlegen' }).click();
  // The ten recovery codes: shown once, on this answer.
  await expect(page.locator('.codes code')).toHaveCount(10);
  codes = await page.locator('.codes code').allTextContents();
  for (const code of codes) expect(code).toMatch(CODE);
  await page.getByRole('link', { name: 'Weiter zu den Geräten' }).click();
  await page.waitForURL('**/geraete');
  await expect(page.getByRole('heading', { level: 1, name: 'Geräte', exact: true })).toBeVisible();
  // The chain says what came about, and it holds no code.
  const { rows } = await asOwner((client) => client.query<{ nutzlast: Record<string, unknown> }>('SELECT nutzlast FROM public.ledger_entry ORDER BY seq'));
  expect(rows.map((row) => row.nutzlast.type)).toEqual(['person_add', 'passkey_add', 'person_enable', 'recovery_codes_created']);
  for (const code of codes) expect(JSON.stringify(rows)).not.toContain(code.replaceAll('-', ''));
});

test('einrichtung_recoveryWithACodeGivesTheOwnerANewKey', async ({ page }) => {
  await page.goto(`${WITH_RULE}/wiederherstellung`);
  // A new key: the old one is lost.
  await plugInKey(page);
  await page.getByLabel('Wiederherstellungscode').fill((codes[0] ?? '').toUpperCase());
  await page.getByRole('button', { name: 'Zugang wiederherstellen' }).click();
  await page.waitForURL('**/geraete');
  const { rows } = await asOwner((client) => client.query<{ nutzlast: Record<string, unknown> }>("SELECT nutzlast FROM public.ledger_entry WHERE nutzlast->>'type' = 'recovery'"));
  expect(rows).toHaveLength(1);
  expect(rows[0].nutzlast).toMatchObject({ person: { name: OWNER_NAME, role: 'owner' }, codes_left: 9, by: OWNER_NAME });
  const used = await asOwner((client) => client.query<{ count: number }>('SELECT count(*)::int AS count FROM recovery_code WHERE used_at IS NOT NULL'));
  expect(used.rows[0].count).toBe(1);
});

test('einrichtung_aUsedCodeIsRefused', async ({ page }) => {
  await page.goto(`${WITH_RULE}/wiederherstellung`);
  await plugInKey(page);
  await page.getByLabel('Wiederherstellungscode').fill(codes[0] ?? '');
  await page.getByRole('button', { name: 'Zugang wiederherstellen' }).click();
  await expect(page.locator('p[role="alert"]')).toHaveText('Dieser Wiederherstellungscode ist unbekannt, schon benutzt oder abgelaufen.');
  expect((await page.context().cookies()).some((cookie) => cookie.name === '__Host-wartung')).toBe(false);
});

test('einrichtung_thereIsOneOwnerAndPrivilegedRolesNeedAHardwareKey', async ({ browser }) => {
  const second = await cli('person', 'bootstrap', '--name', 'Zweiter');
  expect([second.code, second.stderr]).toEqual([1, expect.stringContaining('Es gibt bereits einen Eigentümer')]);

  // A key whose passkeys may synchronise is refused for an admin while the rule is on.
  const word = await invitation('Admina', 'admin');
  const syncing = await newContext(browser);
  const page = await syncing.newPage();
  await page.goto(`${WITH_RULE}/einrichtung`);
  await plugInSyncingKey(page);
  await page.getByLabel('Einrichtungswort').fill(word);
  await page.getByRole('button', { name: 'Passkey anlegen' }).click();
  await expect(page.locator('p[role="alert"]')).toHaveText('Für Eigentümer und Admins ist ein Hardware-Schlüssel nötig, der sich nicht synchronisiert.');
  expect((await syncing.cookies()).some((cookie) => cookie.name === '__Host-wartung')).toBe(false);
  await syncing.close();

  // A technician may use any passkey: Playwright's own authenticator behaves as the platform device.
  const technician = await newContext(browser);
  await technician.credentials.install();
  await registerWithWord(await technician.newPage(), await invitation('Technikerin', 'technician'));
  await technician.close();

  // The word of the admin is not used by the refused registration: it works with a hardware key.
  const admin = await newContext(browser);
  const adminPage = await admin.newPage();
  await plugInKey(adminPage);
  await registerWithWord(adminPage, word);
  // The line names the person; the chip next to it carries the role.
  await expect(adminPage.getByText('Angemeldet als Admina')).toBeVisible();
  await expect(adminPage.locator('.studio-userbar .pill')).toHaveText('Admin');
});

test('einrichtung_withoutTheRuleASyncingKeyIsAnException', async ({ browser }) => {
  const context = await newContext(browser);
  const page = await context.newPage();
  // The notice stands on every page while the rule is off.
  await page.goto(`${WITHOUT_RULE}/anmeldung`);
  await expect(page.locator('p[role="alert"]')).toHaveText(/REQUIRE_HARDWARE_KEY ist aus/);
  await page.goto(`${WITHOUT_RULE}/einrichtung`);
  await plugInSyncingKey(page);
  await page.getByLabel('Einrichtungswort').fill(await invitation('Admin Zwo', 'admin'));
  await page.getByRole('button', { name: 'Passkey anlegen' }).click();
  await page.waitForURL('**/geraete');
  // The exception is in the chain and in the log of the application.
  const { rows } = await asOwner((client) => client.query<{ nutzlast: Record<string, unknown> }>("SELECT nutzlast FROM public.ledger_entry WHERE nutzlast->>'type' = 'hardware_key_exception'"));
  expect(rows.map((row) => row.nutzlast.during)).toEqual(['registration']);
  expect(await logOf(3101)).toContain('hardware key exception: Admin Zwo (admin) registration');
});
