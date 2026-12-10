import { expect, test } from '@playwright/test';
import {
  WITH_RULE,
  asApp,
  deviceMessage,
  ensureOwner,
  invitation,
  newContext,
  plugInKey,
  registerWithWord,
} from './harness';
import { DEVICE_EXPORT_DIR, ensureProofDirs, shoot } from './proof';

const DEVICE_ID = '410200466';
const DEVICE_UUID = 'd2F2ZTUtZ2VyYWV0ZS0x';
const OTHER_ID = '410200467';
const OTHER_UUID = 'd2F2ZTUtZ2VyYWV0ZS0y';

// What every page of the console is built from: the head, the ways on, and the title of the page.
const SHELL = ['header', 'aside', 'main h1'];

// A device of a customer, with the name the list shows. A waiting device reaches no chain: it is given a customer
// first, the same way the operator does it on the page.
const seed = async (id: string, uuid: string, hostname: string): Promise<void> => {
  await deviceMessage('/api/heartbeat', { id, uuid, ver: '1.5.3' });
  await deviceMessage('/api/sysinfo', { id, uuid, hostname, os: 'Windows 11' });
  await asApp((client) =>
    client.query(
      `WITH t AS (INSERT INTO tenant (kind, name, contract_status) VALUES ('customer', 'Export AG', 'active') RETURNING id)
       UPDATE device SET state = 'active', tenant_id = (SELECT id FROM t) WHERE rustdesk_id = $1`,
      [id],
    ),
  );
};

test.beforeAll(async ({ browser }) => {
  ensureProofDirs();
  await ensureOwner(browser);
});

test('geraete_exportTheFilteredInventory', async ({ browser }) => {
  const context = await newContext(browser);
  const page = await context.newPage();
  await plugInKey(page);
  await registerWithWord(page, await invitation('Admin Geräte', 'admin'));
  await seed(DEVICE_ID, DEVICE_UUID, 'EXPORT-01');
  await seed(OTHER_ID, OTHER_UUID, 'EXPORT-02');

  await page.goto(`${WITH_RULE}/geraete`);
  await expect(page.getByRole('heading', { level: 1, name: 'Geräte', exact: true })).toBeVisible();

  // The export stands in the head of the page, next to the reading of the list.
  await expect(page.getByRole('button', { name: 'CSV exportieren' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'JSON exportieren' })).toBeVisible();

  // The search narrows the list to one device; the file is taken from the same filter.
  await page.getByLabel('Suche').fill('EXPORT-01');
  await expect(page.getByRole('heading', { name: /Gerätebestand \(1 von \d+\)/ })).toBeVisible();
  await expect(page.locator('tr', { hasText: 'EXPORT-01' })).toHaveCount(1);
  await expect(page.locator('tr', { hasText: 'EXPORT-02' })).toHaveCount(0);

  // The button hands the file over and reports the entry that covers the reading.
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'CSV exportieren' }).click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/^wartungszentrale-geraete-.*\.csv$/);
  await expect(page.getByRole('status')).toContainText('als Eintrag #');

  // The file itself: a byte order mark for the spreadsheet, the rows of the filter and nothing beside them.
  const exported = await page.evaluate(async () => {
    const res = await fetch('/api/admin/devices/export', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ format: 'csv', search: 'EXPORT-0', zone: 'all', status: 'all' }),
    });
    // Read the bytes, not text(): a decoded text drops the BOM, and the BOM is the point.
    const bytes = new Uint8Array(await res.arrayBuffer());
    return {
      status: res.status,
      seq: res.headers.get('x-device-export-seq'),
      bom: bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf,
      text: new TextDecoder().decode(bytes),
    };
  });
  expect(exported.status).toBe(200);
  expect(Number(exported.seq)).toBeGreaterThan(0);
  expect(exported.bom).toBe(true);
  expect(exported.text).toContain('EXPORT-01');
  expect(exported.text).toContain('EXPORT-02');
  expect(exported.text).toContain('Export AG');
  expect(exported.text).toContain('Kunden-Zone');
  // The proof of the two devices, and no device of another search: the file carries the filter of the list.
  expect(exported.text.trimEnd().split('\r\n')).toHaveLength(3);

  // The JSON names who read it and which entry of the chain covers the reading.
  const json = await page.evaluate(async () => {
    const res = await fetch('/api/admin/devices/export', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ format: 'json', search: 'EXPORT-01', zone: 'all', status: 'all' }),
    });
    return { status: res.status, body: (await res.json()) as { count: number; exportEntrySeq: string; exportedBy: { role: string } } };
  });
  expect(json.status).toBe(200);
  expect(json.body.count).toBe(1);
  expect(json.body.exportedBy.role).toBe('admin');
  expect(Number(json.body.exportEntrySeq)).toBeGreaterThan(0);

  // The reading stands in the chain: the audit log finds the entry under its action.
  await page.goto(`${WITH_RULE}/audit`);
  await page.getByLabel('Aktion').selectOption('device_export');
  await page.getByRole('button', { name: 'Filtern' }).click();
  await expect(page.locator('tbody tr', { hasText: 'Gerätebestand exportiert' }).first()).toBeVisible();

  // The proof in a picture: the page with the filter and the two buttons, on a wide window and on a phone.
  await page.goto(`${WITH_RULE}/geraete`);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByLabel('Suche').fill('EXPORT-0');
  await shoot(page, DEVICE_EXPORT_DIR, 'geraete-export', SHELL);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByLabel('Suche').fill('EXPORT-0');
  await shoot(page, DEVICE_EXPORT_DIR, 'geraete-export', SHELL);
});
