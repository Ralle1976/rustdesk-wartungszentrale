import { expect, test } from '@playwright/test';
import { WITH_RULE, WITHOUT_RULE, asOwner, invitation, logOf, newContext, plugInKey, signIn } from './harness';

const FAILED = 'Die Anmeldung ist fehlgeschlagen. Bitte erneut versuchen.';
const NEEDED = 'Für Eigentümer und Admins ist ein Hardware-Schlüssel nötig, der sich nicht synchronisiert.';
const signedIn = async (context: { cookies(): Promise<{ name: string }[]> }): Promise<boolean> =>
  (await context.cookies()).some((cookie) => cookie.name === '__Host-wartung');

test('anmeldung_refusesAMissingOrAWrongKey', async ({ browser }) => {
  // No passkey at all in the authenticator.
  const empty = await newContext(browser);
  const page = await empty.newPage();
  await plugInKey(page);
  await page.goto(`${WITH_RULE}/anmeldung`);
  await page.getByRole('button', { name: 'Mit Passkey anmelden' }).click();
  await expect(page.locator('p[role="alert"]')).toHaveText('Der Passkey hat nicht geantwortet. Bitte erneut versuchen.');

  // A key the console never saw.
  const wrong = await newContext(browser);
  await wrong.credentials.install();
  await wrong.credentials.create('localhost');
  const other = await wrong.newPage();
  await other.goto(`${WITH_RULE}/anmeldung`);
  await other.getByRole('button', { name: 'Mit Passkey anmelden' }).click();
  await expect(other.locator('p[role="alert"]')).toHaveText(FAILED);

  // Neither one has a session, and a page behind the sign-in sends them back.
  expect(await signedIn(empty)).toBe(false);
  expect(await signedIn(wrong)).toBe(false);
  await other.goto(`${WITH_RULE}/geraete`);
  await other.waitForURL('**/anmeldung');
});

test('anmeldung_requiresAHardwareKeyForAnAdminWhileTheRuleIsOn', async ({ browser }) => {
  const context = await newContext(browser);
  const page = await context.newPage();
  // An admin registers a key on the server without the rule. The flags of the row are then moved to those of a key
  // that may synchronise: what a password manager would have registered, without depending on the authenticator.
  await page.goto(`${WITHOUT_RULE}/einrichtung`);
  await plugInKey(page);
  await page.getByLabel('Einrichtungswort').fill(await invitation('Admin Drei', 'admin'));
  await page.getByRole('button', { name: 'Passkey anlegen' }).click();
  await page.waitForURL('**/geraete');
  await asOwner((client) => client.query(
    "UPDATE passkey SET device_type = 'multiDevice', backed_up = true WHERE person_id = (SELECT id FROM person WHERE name = 'Admin Drei')"));
  await context.clearCookies();
  // Without the rule the sign-in goes through, and it is an exception in the chain and a warning line.
  await signIn(page, WITHOUT_RULE);
  // The same key on the server with the rule: refused, and without a session.
  await context.clearCookies();
  await page.goto(`${WITH_RULE}/anmeldung`);
  await page.getByRole('button', { name: 'Mit Passkey anmelden' }).click();
  await expect(page.locator('p[role="alert"]')).toHaveText(NEEDED);
  expect(await signedIn(context)).toBe(false);
  // The exception names the facts the key was stored with, and the sign-in is the warning line of the application.
  const { rows } = await asOwner((client) => client.query<{ nutzlast: Record<string, unknown> }>(`
    SELECT nutzlast FROM public.ledger_entry
    WHERE nutzlast->>'type' = 'hardware_key_exception' AND nutzlast->'person'->>'name' = 'Admin Drei'`));
  expect(rows).toHaveLength(1);
  expect(rows[0].nutzlast).toMatchObject({ during: 'login', passkey: { device_type: 'multiDevice', backed_up: true } });
  expect(await logOf(3101)).toContain('hardware key exception: Admin Drei (admin) login');
});
