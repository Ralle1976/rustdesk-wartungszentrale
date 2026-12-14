import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { WITH_RULE, asApp, ensureOwner, invitation, newContext, plugInKey, registerWithWord } from './harness';
import { errorWatch } from './proof';

// An export of the audit log is a proof to hand on. The file and its entry in the chain carry the filter the list
// shows — never the one somebody typed into the form of the filter without narrowing the list with it.

const ADMIN = 'Anja Audit';
const NEWEST_EXPORT =
  "SELECT nutzlast->'filter'->>'actor' AS actor, (nutzlast->>'row_count')::int AS row_count FROM public.ledger_entry WHERE nutzlast->>'type' = 'audit_export' ORDER BY seq DESC LIMIT 1";

test.beforeAll(async ({ browser }) => {
  await ensureOwner(browser);
});

test('audit_theExportCarriesTheFilterOfTheList', async ({ browser }) => {
  const context = await newContext(browser);
  const page = await context.newPage();
  const watch = errorWatch();
  watch.attach(page);
  await plugInKey(page);
  await registerWithWord(page, await invitation(ADMIN, 'admin'));

  // What the admin did: the admin invites a technician. The owner's invitation of the admin is the entry of another actor.
  await page.goto(`${WITH_RULE}/audit`);
  const invited = await page.evaluate(async (name) => {
    const res = await fetch('/api/admin/users', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'invite', name, role: 'technician' }),
    });
    return res.status;
  }, 'Bert Beamter');
  expect(invited).toBe(201);

  // The list is narrowed to the name of the admin.
  await page.reload();
  await page.getByLabel('Ausgeführt von').fill(ADMIN);
  await page.getByRole('button', { name: 'Filtern' }).click();
  const list = page.getByRole('region', { name: 'Protokolleinträge' });
  await expect(list.locator('p', { hasText: 'Ausgeführt von:' })).toContainText(ADMIN);
  const heading = list.getByRole('heading', { name: /Einträge \(/ });
  const shown = Number(/\((\d+) angezeigt/.exec(await heading.innerText())?.[1]);
  expect(shown).toBeGreaterThan(0);
  await expect(page.locator('tr', { hasText: 'Person angelegt' }).filter({ hasText: 'Bert Beamter' })).toHaveCount(1);

  // Somebody types another name into the form and exports without narrowing the list with it.
  await page.getByLabel('Ausgeführt von').fill('Bernd');
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'CSV exportieren' }).click(),
  ]);
  await expect(page.getByRole('status').filter({ hasText: 'CSV-Datei exportiert' })).toContainText('als Eintrag #');

  // The file holds the rows of the list: as many as the list shows, the invitation of the technician among them.
  expect(download.suggestedFilename()).toMatch(/^wartungszentrale-audit-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}\.csv$/);
  const file = await readFile((await download.path())!, 'utf8');
  expect(file.trimEnd().split('\r\n')).toHaveLength(shown + 1);
  expect(file).toContain('Bert Beamter');

  // The entry of the export names the filter of the list and the number of its rows.
  const { rows } = await asApp((client) => client.query<{ actor: string | null; row_count: number }>(NEWEST_EXPORT));
  expect(rows).toEqual([{ actor: ADMIN, row_count: shown }]);

  // The list still shows the narrowed entries: the typed name was never applied.
  await expect(list.locator('p', { hasText: 'Ausgeführt von:' })).toContainText(ADMIN);
  await expect(page.locator('tr', { hasText: 'Person angelegt' }).filter({ hasText: 'Bert Beamter' })).toHaveCount(1);

  await watch.expectClean();
  await context.close();
});
