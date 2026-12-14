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
import { SESSIONS_DIR, ensureProofDirs, shoot } from './proof';

const DEVICE_ID = '410200455';
const DEVICE_UUID = 'c3RhZ2VzLXNlc3QtMQ==';
// The nonce of a report: the client repeats a report with the same one, so every report needs its own.
const NONCE = (letter: string): string => `${letter.repeat(8)}-1111-2222-3333-444455556666`;

test.beforeAll(async ({ browser }) => {
  ensureProofDirs();
  await ensureOwner(browser);
});

test('sitzungen_showTheSessionsOfTheLedger', async ({ browser }) => {
  const context = await newContext(browser);
  const page = await context.newPage();
  await plugInKey(page);
  await registerWithWord(page, await invitation('Admin Sitzungen', 'admin'));

  // A device of a customer, with a name.
  await deviceMessage('/api/heartbeat', { id: DEVICE_ID, uuid: DEVICE_UUID, ver: '1.5.3' });
  await deviceMessage('/api/sysinfo', { id: DEVICE_ID, uuid: DEVICE_UUID, hostname: 'SITZ-01', os: 'Windows 11' });
  // A waiting device reaches no chain: it is given a customer first.
  await asApp((client) =>
    client.query(
      `WITH t AS (INSERT INTO tenant (kind, name, contract_status) VALUES ('customer', 'Sitzungen AG', 'active') RETURNING id)
       UPDATE device SET state = 'active', tenant_id = (SELECT id FROM t) WHERE rustdesk_id = $1`,
      [DEVICE_ID],
    ),
  );

  // A remote session: a knock and its end.
  await deviceMessage('/api/audit/conn', {
    id: DEVICE_ID, uuid: DEVICE_UUID, conn_id: '853', session_id: '0',
    nonce: NONCE('a'), action: 'new', type: '0', primary_auth: '1',
  });
  await deviceMessage('/api/audit/conn', {
    id: DEVICE_ID, uuid: DEVICE_UUID, conn_id: '853', session_id: '0',
    nonce: NONCE('b'), action: 'close', type: '0', primary_auth: '1',
  });

  await page.goto(`${WITH_RULE}/sitzungen`);
  await expect(page.getByRole('heading', { level: 1, name: 'Sitzungen', exact: true })).toBeVisible();

  // The page in a picture: on a wide window and on a phone.
  await shoot(page, SESSIONS_DIR, 'sitzungen', ['header', 'aside', 'main h1']);
  await page.setViewportSize({ width: 390, height: 844 });
  await shoot(page, SESSIONS_DIR, 'sitzungen', ['header', 'aside', 'main h1']);
  await page.setViewportSize({ width: 1440, height: 900 });

  const row = page.locator('tr', { hasText: DEVICE_ID });
  await expect(row).toContainText('SITZ-01');
  await expect(row).toContainText('Sitzungen AG');
  await expect(row).toContainText('beendet');

  // The filter of the page narrows the list to the device.
  await page.getByLabel('RustDesk-ID').fill(DEVICE_ID);
  await page.getByRole('button', { name: 'Filtern' }).click();
  await expect(page.getByRole('heading', { name: 'Sitzungen (1 von 1)' })).toBeVisible();
  await expect(page.locator('tr', { hasText: DEVICE_ID })).toHaveCount(1);

  // The export of the applied filter: an admin sees the two buttons of the page head, and the file the
  // route hands over carries the rows of the list and names its entry in the chain.
  await expect(page.getByRole('button', { name: 'CSV exportieren' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'JSON exportieren' })).toBeVisible();
  const exported = await page.evaluate(async (deviceId) => {
    const res = await fetch('/api/admin/sessions/export', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ format: 'csv', device: deviceId, zone: '', from: '', to: '' }),
    });
    // Read the bytes, not text(): a decoded text drops the BOM, and the BOM is the point.
    const bytes = new Uint8Array(await res.arrayBuffer());
    return {
      status: res.status,
      seq: res.headers.get('x-session-export-seq'),
      bom: bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf,
      text: new TextDecoder().decode(bytes),
    };
  }, DEVICE_ID);
  expect(exported.status).toBe(200);
  expect(Number(exported.seq)).toBeGreaterThan(0);
  expect(exported.bom).toBe(true);
  expect(exported.text).toContain('SITZ-01');

  // The device list leads to the sessions of the device, with the device in the filter.
  await page.goto(`${WITH_RULE}/geraete`);
  await page.locator('tr', { hasText: DEVICE_ID }).getByRole('link', { name: DEVICE_ID }).click();
  await expect(page).toHaveURL(new RegExp(`/sitzungen\\?device=${DEVICE_ID}`));
  await expect(page.getByLabel('RustDesk-ID')).toHaveValue(DEVICE_ID);

  // The proof of a session stands in the audit log, narrowed to this one device: the reader of the audit log
  // takes a device for exactly this one only with its UUID and its zone; the ID alone lists every device of the ID.
  await page.getByRole('link', { name: 'Protokoll' }).first().click();
  await expect(page).toHaveURL(/\/audit\?/);
  const target = new URL(page.url());
  expect([target.pathname, Object.fromEntries(target.searchParams)]).toEqual([
    '/audit',
    { device: DEVICE_ID, uuid: DEVICE_UUID, zone: 'kunden' },
  ]);
  await expect(page.getByRole('textbox', { name: 'Gerät' })).toHaveValue(DEVICE_ID);
  await expect(page.getByLabel('Geräte-UUID')).toHaveValue(DEVICE_UUID);
});
