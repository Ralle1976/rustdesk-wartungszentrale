import { expect, test } from '@playwright/test';
import {
  WITH_RULE,
  asApp,
  ensureOwner,
  invitation,
  newContext,
  plugInKey,
  raw,
  registerWithWord,
} from './harness';
import { BATCH_DIR, ensureProofDirs, shoot } from './proof';

// What every page of the console is built from: the head, the ways on, and the title of the page.
const SHELL = ['header', 'aside', 'main h1'];

const DEVICE_A = { rid: '420100001', uuid: Buffer.from('sammel-a1').toString('base64'), name: 'SAMMEL-01' };
const DEVICE_B = { rid: '420100002', uuid: Buffer.from('sammel-a2').toString('base64'), name: 'SAMMEL-02' };
const DEVICE_ACTIVE = { rid: '420100003', uuid: Buffer.from('sammel-a3').toString('base64'), name: 'SAMMEL-03' };
const DEVICE_INTERN = { rid: '420100004', uuid: Buffer.from('sammel-i1').toString('base64'), name: 'SAMMEL-04' };

// Two tenants with the same name, the same kind and the same number of devices, whose UUIDs share their last four
// digits: only a label that grows past the ending tells them apart (AT-W6-29).
const TENANT_A = '11111111-1111-4111-8111-000000000001';
const TENANT_B = '11111111-1111-4111-8111-000000010001';
const TENANT_MARKUP = '<img src=x onerror=window.__w6xss=1>';

const ZONE_LABEL = 'Kunden-Zone';

const seedDevice = async (
  device: { rid: string; uuid: string; name: string },
  zone: 'kunden' | 'intern' = 'kunden',
): Promise<void> => {
  const host = zone === 'intern' ? 'wartung-dev-intern.test' : 'wartung-dev-kunden.test';
  const post = (path: string, body: unknown): Promise<unknown> =>
    raw(3100, 'POST', path, { host, 'content-type': 'application/json', 'x-real-ip': '203.0.113.10' }, JSON.stringify(body));
  await post('/api/heartbeat', { id: device.rid, uuid: device.uuid, ver: '1.5.3' });
  await post('/api/sysinfo', { id: device.rid, uuid: device.uuid, hostname: device.name, os: 'Windows 11' });
};

test.beforeAll(async ({ browser }) => {
  ensureProofDirs();
  await ensureOwner(browser);
});

// A manager of the console: only this role may choose devices and run the Sammel-Freigabe.
const admin = async (browser: Parameters<typeof newContext>[0], name: string) => {
  const context = await newContext(browser);
  const page = await context.newPage();
  await plugInKey(page);
  await registerWithWord(page, await invitation(name, 'admin'));
  return { context, page };
};

test('geraete_sammelTheWaitingDevicesOfOneZone', async ({ browser }) => {
  const { page } = await admin(browser, 'Admin Sammel');

  // Two waiting devices of the customer zone, one released device (no checkbox), one waiting device of the
  // internal zone for the mixed hint (AT-W6-12).
  await seedDevice(DEVICE_A);
  await seedDevice(DEVICE_B);
  await seedDevice(DEVICE_ACTIVE);
  await seedDevice(DEVICE_INTERN, 'intern');
  await asApp((client) =>
    client.query(
      `WITH t AS (INSERT INTO tenant (kind, name, contract_status) VALUES ('customer', 'Erstkunde', 'active') RETURNING id)
       UPDATE device SET state = 'active', tenant_id = (SELECT id FROM t) WHERE rustdesk_id = $1`,
      [DEVICE_ACTIVE.rid],
    ),
  );
  // The two tenants of the same name, both without a device: their labels differ only past the shared ending.
  await asApp((client) =>
    client.query(
      `INSERT INTO tenant (id, kind, name, contract_status)
       VALUES ($1, 'customer', 'Haus A', 'active'), ($2, 'customer', 'Haus A', 'active')`,
      [TENANT_A, TENANT_B],
    ),
  );

  await page.goto(`${WITH_RULE}/geraete`);
  await expect(page.getByRole('heading', { level: 1, name: 'Geräte', exact: true })).toBeVisible();
  await page.getByLabel('Suche').fill('SAMMEL-0');
  await expect(page.locator('tr', { hasText: DEVICE_A.name })).toHaveCount(1);

  // Only a waiting row carries a box; the released device has none.
  const boxA = page.getByRole('checkbox', { name: `Gerät ${DEVICE_A.rid} für die Sammel-Freigabe wählen` });
  const boxB = page.getByRole('checkbox', { name: `Gerät ${DEVICE_B.rid} für die Sammel-Freigabe wählen` });
  const boxActive = page.getByRole('checkbox', { name: `Gerät ${DEVICE_ACTIVE.rid} für die Sammel-Freigabe wählen` });
  await expect(boxA).toBeVisible();
  await expect(boxB).toBeVisible();
  await expect(boxActive).toHaveCount(0);

  // The bar counts the selection; without a tenant the release button stays off.
  const bar = page.getByRole('region', { name: 'Sammel-Freigabe' });
  await expect(bar.getByRole('heading')).toContainText('Sammel-Freigabe (0 ausgewählt)');
  const release = bar.getByRole('button', { name: 'Auswahl freigeben' });
  await expect(release).toBeDisabled();

  await boxA.check();
  await boxB.check();
  await expect(bar.getByRole('heading')).toContainText('Sammel-Freigabe (2 ausgewählt)');

  // The two same-named tenants are told apart in the list (AT-W6-29): zone, number of devices, ending — and the
  // ending grows past the four digits the two share.
  const select = page.getByLabel('Mandant für die Sammel-Freigabe');
  const labels = await select.locator('option').allTextContents();
  const hausA = labels.filter((label) => label.startsWith('Haus A'));
  expect(hausA).toHaveLength(2);
  expect(hausA[0]).not.toBe(hausA[1]);
  expect(hausA.every((label) => label.includes(ZONE_LABEL) && label.includes('0 Geräte'))).toBe(true);
  expect(hausA.join(' ')).toContain('…00000001');
  expect(hausA.join(' ')).toContain('…00010001');

  await select.selectOption(TENANT_B);
  await expect(release).toBeEnabled();
  await release.click();

  // The question names the number and the tenant, and says that the step cannot be undone.
  const question = page.getByRole('group', { name: 'Bestätigung erforderlich' });
  await expect(question).toBeVisible();
  await expect(question).toContainText('2 Geräte dem Mandanten');
  await expect(question).toContainText('Haus A');
  await expect(question).toContainText('Eine Zuordnung lässt sich nicht rückgängig machen.');
  await expect(question.getByRole('button', { name: 'Zuordnen und freigeben' })).toBeFocused();

  const viewports: [number, number][] = [[1440, 900], [1280, 800], [390, 844]];
  for (const [width, height] of viewports) {
    await page.setViewportSize({ width, height });
    await shoot(page, BATCH_DIR, 'sammel-auswahl', SHELL);
  }
  await page.setViewportSize({ width: 1440, height: 900 });

  // The cancel keeps the selection and hands the focus back to the button that asked.
  await question.getByRole('button', { name: 'Abbrechen' }).click();
  await expect(question).toHaveCount(0);
  await expect(release).toBeFocused();
  await expect(bar.getByRole('heading')).toContainText('Sammel-Freigabe (2 ausgewählt)');

  await release.click();
  await page.getByRole('button', { name: 'Zuordnen und freigeben' }).click();

  // The answer: the six counters apart, one line per device, and the success word (AT-W6-11).
  const result = bar.getByRole('status');
  await expect(result).toContainText(
    'Zugeordnet 2 · Im Konflikt 0 · Nachweis nicht geschrieben 0 · Gerät nicht aktualisiert 0 · Abgewiesen 0 · Nicht versucht 0',
  );
  const lines = page.getByRole('list', { name: 'Ergebnis der Sammel-Freigabe' }).getByRole('listitem');
  await expect(lines).toHaveCount(2);
  await expect(lines.first()).toContainText(DEVICE_A.rid);
  await expect(lines.first()).toContainText('zugeordnet');
  await expect(lines.first()).toContainText('Eintrag #');
  await expect(lines.nth(1)).toContainText(DEVICE_B.rid);
  await expect(lines.nth(1)).toContainText('zugeordnet');
  // No range for the entry numbers: each line names its own.
  await expect(lines.first()).not.toContainText('–');

  // The proof in pictures while the answer stands: the counters, the two lines and the way to the audit log.
  for (const [width, height] of viewports) {
    await page.setViewportSize({ width, height });
    await shoot(page, BATCH_DIR, 'sammel-ergebnis', SHELL);
  }
  await page.setViewportSize({ width: 1440, height: 900 });

  // The entries of the batch are in the chain, under the batch of the answer.
  const auditLink = page.getByRole('link', { name: 'Einträge dieser Aktion im Audit-Log' });
  const href = await auditLink.getAttribute('href');
  expect(href).toMatch(/^\/audit\?batch=/);
  await auditLink.click();
  await expect(page).toHaveURL(/\/audit\?batch=/);
  const batchRows = page.locator('tbody tr');
  await expect(batchRows).toHaveCount(2);
  await expect(page.locator('tbody').getByText('Sammelzuordnung (Position 1 von 2)')).toBeVisible();
  await expect(page.locator('tbody').getByText('Sammelzuordnung (Position 2 von 2)')).toBeVisible();

  // Back on the list: both devices are released, the selection is empty, and the boxes are gone (AT-W6-11).
  await page.goto(`${WITH_RULE}/geraete`);
  await page.getByLabel('Suche').fill('SAMMEL-0');
  await expect(page.locator('tr', { hasText: DEVICE_A.name })).toContainText('Haus A');
  await expect(page.locator('tr', { hasText: DEVICE_B.name })).toContainText('Haus A');
  await expect(boxA).toHaveCount(0);
  await expect(boxB).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Sammel-Freigabe' }).getByRole('heading')).toContainText('(0 ausgewählt)');
});

test('geraete_sammelNamesTheMixedZoneAndTheCap', async ({ browser }) => {
  const { page } = await admin(browser, 'Admin Sammel Deckel');
  // 130 waiting devices of the customer zone: the head box selects the first 100 of the shown order, no more.
  await asApp((client) =>
    client.query(
      `INSERT INTO device (rustdesk_id, device_uuid, zone, state, hostname, first_seen_at)
       SELECT '4210' || lpad(i::text, 4, '0'), 'Y2FwLXV1aWQt' || lpad(i::text, 4, '0'), 'kunden', 'pending',
              'CAP-' || lpad(i::text, 3, '0'), now() - interval '1 day'
       FROM generate_series(1, 130) AS i`,
    ),
  );
  // The third tenant carries markup in its name: a name is text, never a piece of the page (AT-W6-29).
  await asApp((client) =>
    client.query(`INSERT INTO tenant (kind, name, contract_status) VALUES ('customer', $1, 'active')`, [TENANT_MARKUP]),
  );

  await page.goto(`${WITH_RULE}/geraete`);
  await page.getByLabel('Suche').fill('CAP-');
  const bar = page.getByRole('region', { name: 'Sammel-Freigabe' });
  const headBox = page.getByRole('checkbox', { name: 'Alle sichtbaren wartenden Geräte für die Sammel-Freigabe wählen' });

  // The head box takes the first 100 of the shown order — the box itself stays off, because 30 waiting devices
  // of the filter are still unchosen — the 101st stays off with its sentence.
  await headBox.click();
  await expect(bar.getByRole('heading')).toContainText('Sammel-Freigabe (100 ausgewählt)');
  const rowBoxes = 'tbody input[type="checkbox"][aria-label*="für die Sammel-Freigabe wählen"]';
  await expect(page.locator(`${rowBoxes}:checked`)).toHaveCount(100);
  await expect(page.locator(rowBoxes)).toHaveCount(130);
  const nextOne = page.getByRole('checkbox', { name: 'Gerät 42100101 für die Sammel-Freigabe wählen' });
  await nextOne.click();
  await expect(nextOne).not.toBeChecked();
  const listPanel = page.getByRole('region', { name: 'Geräteliste und Filter' });
  await expect(listPanel.getByRole('alert')).toContainText('Höchstens 100 Geräte je Anmeldung. Die übrigen bitte in einem zweiten Durchgang wählen.');
  await expect(bar.getByRole('heading')).toContainText('Sammel-Freigabe (100 ausgewählt)');
  await expect(page.getByText('Höchstens 100 Geräte je Anmeldung. Die übrigen bitte in einem zweiten Durchgang wählen.')).toHaveCount(2);

  // A mixed selection turns the tenant select off and says why: one waiting device of each zone, both visible.
  await bar.getByRole('button', { name: 'Auswahl aufheben' }).click();
  await expect(bar.getByRole('heading')).toContainText('Sammel-Freigabe (0 ausgewählt)');
  await page.getByLabel('Suche').fill('');
  const capFirst = page.getByRole('checkbox', { name: 'Gerät 42100001 für die Sammel-Freigabe wählen' });
  const internBox = page.getByRole('checkbox', { name: `Gerät ${DEVICE_INTERN.rid} für die Sammel-Freigabe wählen` });
  await capFirst.check();
  await internBox.check();
  await expect(bar.getByText('Ein Mandant gehört zu einer Zone. Bitte nur Geräte einer Zone auswählen.')).toBeVisible();
  await expect(page.getByLabel('Mandant für die Sammel-Freigabe')).toBeDisabled();

  // The markup tenant stands in the list as text; choosing it shows the same text in the question, and the
  // handler of the markup never runs.
  await internBox.uncheck();
  const select = page.getByLabel('Mandant für die Sammel-Freigabe');
  await expect(select).toBeEnabled();
  const markupOption = select.locator('option', { hasText: TENANT_MARKUP });
  const markupId = await markupOption.getAttribute('value');
  expect(markupId).toBeTruthy();
  await select.selectOption(markupId as string);
  await page.getByRole('button', { name: 'Auswahl freigeben' }).click();
  const question = page.getByRole('group', { name: 'Bestätigung erforderlich' });
  await expect(question).toContainText(TENANT_MARKUP);
  expect(await page.locator('img[src="x"]').count()).toBe(0);
  expect(await page.evaluate(() => (window as unknown as { __w6xss?: number }).__w6xss)).toBeUndefined();

  // The proof in a picture: the cap and the mixed hint on a wide window and on a phone.
  await page.getByRole('button', { name: 'Abbrechen' }).click();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByLabel('Suche').fill('CAP-');
  await headBox.click();
  await shoot(page, BATCH_DIR, 'sammel-deckel', SHELL);
  await page.setViewportSize({ width: 390, height: 844 });
  await shoot(page, BATCH_DIR, 'sammel-deckel', SHELL);
  await page.setViewportSize({ width: 1440, height: 900 });
});
