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
import { DEVICE_DETAIL_DIR, ensureProofDirs, shoot } from './proof';

// What every page of the console is built from: the head, the ways on, and the title of the page.
const SHELL = ['header', 'aside', 'main h1'];

const DEVICE = {
  rid: '420200001',
  uuid: Buffer.from('detail-1').toString('base64'),
  hostname: 'DETAIL-01',
  os: 'Windows 11',
  cpu: 'AMD Ryzen 7 5800X',
  memory: '16 GB',
  username: 'm.beispiel',
};
const TENANT = 'Detail AG';
const TENANT_MARKUP = '<img src=x onerror=window.__w6xss=1>';
// The address of the report below: it may stand in the chain, never in the page.
const REPORT_ADDRESS = '203.0.113.10';

test.beforeAll(async ({ browser }) => {
  ensureProofDirs();
  await ensureOwner(browser);
});

test('geraete_detailReadsOneDeviceExactly', async ({ browser }) => {
  const context = await newContext(browser);
  const page = await context.newPage();
  await plugInKey(page);
  await registerWithWord(page, await invitation('Admin Detail', 'admin'));

  // A waiting device reports its inventory; a customer tenant exists for the assignment.
  await deviceMessage('/api/heartbeat', { id: DEVICE.rid, uuid: DEVICE.uuid, ver: '1.5.3' });
  await deviceMessage('/api/sysinfo', {
    id: DEVICE.rid, uuid: DEVICE.uuid, hostname: DEVICE.hostname, os: DEVICE.os,
    cpu: DEVICE.cpu, memory: DEVICE.memory, username: DEVICE.username,
  });
  const tenantId = (await asApp((client) => client.query<{ id: string }>(
    `INSERT INTO tenant (kind, name, contract_status) VALUES ('customer', $1, 'active') RETURNING id`, [TENANT],
  ))).rows[0].id;

  // The assignment over the page, so that the chain carries the entry the history shows (§3.1.3).
  await page.goto(`${WITH_RULE}/geraete`);
  await page.getByLabel('Suche').fill(DEVICE.hostname);
  const row = page.locator('tr', { hasText: DEVICE.hostname });
  await row.getByLabel(`Mandant für ${DEVICE.rid}`).selectOption(tenantId);
  await row.getByRole('button', { name: 'Freigeben' }).click();
  await expect(page.getByRole('status')).toContainText(`„${DEVICE.hostname}“ (${DEVICE.rid}) wurde zugeordnet und freigegeben`);

  // The host name leads to the device: the console id in the address, not the RustDesk id (AT-W6-13/32d).
  const device = (await asApp((client) => client.query<{ id: string }>(
    'SELECT id FROM device WHERE rustdesk_id = $1', [DEVICE.rid],
  ))).rows[0];
  await row.getByRole('link', { name: DEVICE.hostname }).click();
  await expect(page).toHaveURL(`${WITH_RULE}/geraete/${device.id}`);

  // The facts of the row, each under its own name (AT-W6-14).
  const data = page.getByRole('region', { name: 'Gerätedaten' });
  await expect(data.getByRole('heading', { level: 1 })).toHaveText(DEVICE.hostname);
  await expect(data).toContainText(DEVICE.rid);
  await expect(data).toContainText('Kunden-Zone');
  await expect(data).toContainText('Online');
  await expect(data).toContainText(TENANT);
  await expect(data).toContainText(DEVICE.os);
  await expect(data).toContainText('RustDesk 1.5.3');
  await expect(data).toContainText(DEVICE.username);
  await expect(data).toContainText(DEVICE.cpu);
  await expect(data).toContainText(DEVICE.memory);

  // The two identifiers under their own names, each copiable: the console id of the row, and the UUID the
  // client reported (the same value the export writes in its column of that name).
  // The two identifiers were moved from 'Faktenzeile' to 'Gerätedaten' (AT-W6-14/19).
  const facts = page.getByRole('region', { name: 'Faktenzeile' });
  await expect(facts).toContainText('Erstkontakt');
  await expect(facts).toContainText('Letzter Heartbeat');
  const deviceData = page.getByRole('region', { name: 'Gerätedaten' });
  await expect(deviceData.getByText(device.id, { exact: true })).toBeVisible();
  await expect(deviceData.getByText(DEVICE.uuid, { exact: true })).toBeVisible();

  // The administrative history: the entry of the assignment, with the effect line of the pure rule (AT-W6-15/26).
  const history = page.getByRole('region', { name: 'Verwaltungsverlauf' });
  const historyRows = history.locator('tbody tr');
  await expect(historyRows).toHaveCount(1);
  await expect(historyRows.first()).toContainText('Gerät zugeordnet');
  await expect(historyRows.first()).toContainText('wirksam');
  await expect(historyRows.first()).toContainText(DEVICE.rid);

  // The stored payload names exactly the fields of the table (§7): the device part, the tenant, the previous
  // state and the five fields of the actor — nothing about the connection or the client.
  await historyRows.first().getByText('Gespeicherte Details (JSON)').click();
  const stored = await historyRows.first().locator('pre').textContent();
  expect(Object.keys(JSON.parse(stored ?? '{}')).sort()).toEqual([
    'by', 'by_id', 'by_role', 'device', 'os_user', 'previous_state', 'previous_tenant_id', 'tenant', 'type', 'verified_at',
  ]);
  const payload = JSON.parse(stored ?? '{}') as { device: Record<string, unknown>; tenant: Record<string, unknown> };
  expect(Object.keys(payload.device).sort()).toEqual(['device_uuid', 'id', 'rustdesk_id', 'zone']);
  expect(Object.keys(payload.tenant).sort()).toEqual(['id', 'kind', 'name']);
  expect(payload.device).toMatchObject({ id: device.id, rustdesk_id: DEVICE.rid, device_uuid: DEVICE.uuid, zone: 'kunden' });
  // Closed again: the pictures below show the page as a reader finds it.
  await historyRows.first().locator('summary').click();

  // A device that reports no session says so, and says why it cannot (AT-W6-16): the page reads no connection report.
  const sessions = page.getByRole('region', { name: 'Sitzungen' });
  await expect(sessions).toContainText('Noch keine Sitzungen für dieses Gerät.');
  // The address the client reported with stands in no line and in no byte of the delivered document (AT-W6-17).
  expect(await page.content()).not.toContain(REPORT_ADDRESS);

  // Every way on carries all three identifiers of this row (AT-W6-18/32). Both links are the ones of the facts
  // line, not the entries of the side navigation.
  const auditLink = facts.getByRole('link', { name: 'Audit-Log' });
  const sessionsLink = facts.getByRole('link', { name: 'Sitzungen' });
  const expectedAudit = `/audit?device=${encodeURIComponent(DEVICE.rid)}&uuid=${encodeURIComponent(DEVICE.uuid)}&zone=kunden`;
  const expectedSessions = `/sitzungen?device=${encodeURIComponent(DEVICE.rid)}&zone=kunden&uuid=${encodeURIComponent(DEVICE.uuid)}`;
  await expect(auditLink).toHaveAttribute('href', expectedAudit);
  await expect(sessionsLink).toHaveAttribute('href', expectedSessions);
  await expect(page.getByRole('link', { name: 'Zur Geräteliste' })).toHaveAttribute('href', '/geraete');
  await expect(page.locator('aside').getByRole('link', { name: 'Geräte', exact: true })).toHaveAttribute('aria-current', 'page');

  // The page writes nothing: no release, no lock, no form (AT-W6-13).
  await expect(page.getByRole('button', { name: 'Freigeben' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Sperren' })).toHaveCount(0);
  await expect(page.locator('form')).toHaveCount(0);

  // The proof in pictures: the three viewports of the acceptance test (AT-W6-19).
  for (const [width, height] of [[1440, 900], [1280, 800], [390, 844]] as [number, number][]) {
    await page.setViewportSize({ width, height });
    await shoot(page, DEVICE_DETAIL_DIR, 'geraete-detail', SHELL);
  }
  await page.setViewportSize({ width: 1440, height: 900 });

  // The audit link leads to the entries of THIS device, and only to them.
  await auditLink.click();
  await expect(page).toHaveURL(new RegExp('/audit\\?device='));
  await expect(page.locator('tbody tr')).toHaveCount(1);
  await expect(page.locator('tbody tr').first()).toContainText('Gerät zugeordnet');
  await expect(page.locator('tbody tr').first()).toContainText(DEVICE.rid);

  // A UUID nobody knows, and a path that is no UUID at all: both 404, and the second one without a database
  // query (AT-W6-13).
  const unknown = await page.goto(`${WITH_RULE}/geraete/00000000-0000-4000-8000-000000000000`);
  expect(unknown?.status()).toBe(404);
  await expect(page.getByRole('heading', { name: 'Seite nicht gefunden' })).toBeVisible();
  const notAUuid = await page.goto(`${WITH_RULE}/geraete/keine-uuid`);
  expect(notAUuid?.status()).toBe(404);

  // A tenant name with markup reaches the page as text — in the head of the page and in the history, whose payload
  // was hashed with the name of the assignment (AT-W6-17). The device is a second one: the first keeps its clean
  // name for the pictures above.
  const SECOND = { rid: '420200002', uuid: Buffer.from('detail-2').toString('base64'), hostname: 'DETAIL-02' };
  await deviceMessage('/api/heartbeat', { id: SECOND.rid, uuid: SECOND.uuid, ver: '1.5.3' });
  await deviceMessage('/api/sysinfo', { id: SECOND.rid, uuid: SECOND.uuid, hostname: SECOND.hostname, os: DEVICE.os });
  const markupTenant = (await asApp((client) => client.query<{ id: string }>(
    `INSERT INTO tenant (kind, name, contract_status) VALUES ('customer', $1, 'active') RETURNING id`, [TENANT_MARKUP],
  ))).rows[0].id;
  await page.goto(`${WITH_RULE}/geraete`);
  await page.getByLabel('Suche').fill(SECOND.hostname);
  const secondRow = page.locator('tr', { hasText: SECOND.hostname });
  await secondRow.getByLabel(`Mandant für ${SECOND.rid}`).selectOption(markupTenant);
  await secondRow.getByRole('button', { name: 'Freigeben' }).click();
  await expect(page.getByRole('status')).toContainText(`„${SECOND.hostname}“ (${SECOND.rid}) wurde zugeordnet und freigegeben`);

  const second = (await asApp((client) => client.query<{ id: string }>(
    'SELECT id FROM device WHERE rustdesk_id = $1', [SECOND.rid],
  ))).rows[0];
  await page.goto(`${WITH_RULE}/geraete/${second.id}`);
  await expect(page.getByRole('region', { name: 'Gerätedaten' })).toContainText(TENANT_MARKUP);
  const markupHistory = page.getByRole('region', { name: 'Verwaltungsverlauf' });
  // The table view of the history list (the block view for narrow screens carries the same words).
  await markupHistory.locator('tbody summary').click();
  await expect(markupHistory.locator('tbody pre').first()).toContainText(TENANT_MARKUP);
  expect(await page.locator('img[src="x"]').count()).toBe(0);
  expect(await page.evaluate(() => (window as unknown as { __w6xss?: number }).__w6xss)).toBeUndefined();
});
