import { expect, test, type Browser } from '@playwright/test';
import { OWNER_NAME, WORD, WITH_RULE, asApp, cli, invitation, newContext, plugInKey, registerWithWord } from './harness';

// If 03-sitzung runs on its own without 01-einrichtung before it, bootstrap and activate the owner once.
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

// The stored times move, the tests do not wait half an hour or twelve hours. The interval is a constant of this file, never an input.
const aged = (name: string, lastSeenInterval: '0 minutes' | '29 minutes' | '31 minutes', createdInterval?: '13 hours'): Promise<unknown> =>
  asApp((client) => client.query(
    `UPDATE console_session
     SET last_seen_at = last_seen_at - interval '${lastSeenInterval}'${createdInterval ? `, created_at = created_at - interval '${createdInterval}'` : ''}
     WHERE person_id = (SELECT id FROM person WHERE name = $1)`,
    [name],
  ));

// A technician with a key and a session, as a sign-in leaves them.
async function technician(browser: Browser, name: string) {
  const context = await newContext(browser);
  const page = await context.newPage();
  await plugInKey(page);
  await registerWithWord(page, await invitation(name, 'technician'));
  return page;
}

test('anmeldung_endsAfterTheIdleTime', async ({ browser }) => {
  const page = await technician(browser, 'Techniker Zwei');
  // Twenty-nine minutes later the page still opens, and the time of the session moves with the request.
  await aged('Techniker Zwei', '29 minutes');
  await page.goto(`${WITH_RULE}/geraete`);
  await expect(page.getByRole('heading', { level: 1, name: 'Geräte', exact: true })).toBeVisible();
  // Thirty-one minutes without a request end the session.
  await aged('Techniker Zwei', '31 minutes');
  await page.goto(`${WITH_RULE}/geraete`);
  await page.waitForURL('**/anmeldung');
});

test('anmeldung_endsAfterTwelveHours', async ({ browser }) => {
  const page = await technician(browser, 'Techniker Drei');
  // Active until the end: the idle time never ran out, the age ends the session.
  await aged('Techniker Drei', '0 minutes', '13 hours');
  await page.goto(`${WITH_RULE}/geraete`);
  await page.waitForURL('**/anmeldung');
});

test('anmeldung_signingOutEndsTheSession', async ({ browser }) => {
  const page = await technician(browser, 'Techniker Vier');
  await page.getByRole('button', { name: 'Abmelden' }).click();
  await page.waitForURL('**/anmeldung');
  await page.goto(`${WITH_RULE}/geraete`);
  await page.waitForURL('**/anmeldung');
});
