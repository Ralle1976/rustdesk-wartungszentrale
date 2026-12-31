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

// The groups of the devices: the folder tree of the page, the select of a row and the filters of the breadcrumb
// of a device. The database of the run is shared by all specs, so the assertions name what this spec made and
// never the number of devices of the others.
test.describe('Gerätegruppen in der Geräteliste', () => {
  test.beforeAll(async ({ browser }) => {
    await ensureOwner(browser);
  });

  const DEVICE_ID = '420100077';
  const DEVICE_UUID = 'Z3J1cHBlbi1nZXJhdC0xMjM0';

  test('der Ordnerbaum zeigt die Gruppen, die Zeile bietet nur die des eigenen Mandanten', async ({ browser }) => {
    const context = await newContext(browser);
    const page = await context.newPage();
    await plugInKey(page);
    await registerWithWord(page, await invitation('Admin Gruppen', 'admin'));

    // Two tenants with a group each, and a device in the first one.
    const own = await asApp((client) =>
      client.query("INSERT INTO tenant (kind, name, contract_status) VALUES ('customer', 'Gruppen GmbH', 'active') RETURNING id"),
    );
    const tenantId = own.rows[0].id;
    const group = await asApp((client) =>
      client.query('INSERT INTO device_group (tenant_id, name, sort_order) VALUES ($1, $2, 0) RETURNING id', [tenantId, 'Werkstatt Nord']),
    );
    const groupId = group.rows[0].id;
    const other = await asApp((client) =>
      client.query("INSERT INTO tenant (kind, name, contract_status) VALUES ('customer', 'Fremde GmbH', 'active') RETURNING id"),
    );
    await asApp((client) =>
      client.query('INSERT INTO device_group (tenant_id, name, sort_order) VALUES ($1, $2, 0)', [other.rows[0].id, 'Fremde Gruppe']),
    );

    await deviceMessage('/api/heartbeat', { id: DEVICE_ID, uuid: DEVICE_UUID, ver: '1.5.3' });
    await deviceMessage('/api/sysinfo', { id: DEVICE_ID, uuid: DEVICE_UUID, hostname: 'GRUPPEN-PC', os: 'Windows 11' });
    await asApp((client) =>
      client.query("UPDATE device SET state = 'active', tenant_id = $1 WHERE rustdesk_id = $2", [tenantId, DEVICE_ID]),
    );

    await page.goto(`${WITH_RULE}/geraete`);

    // The tree stands filled: the group of the tenant is there, and it is the only group of that tenant.
    const tree = page.locator('.device-folder-tree');
    await expect(tree.getByRole('button', { name: 'Werkstatt Nord (0)' })).toBeVisible();
    await expect(tree.getByRole('button', { name: /Fremde Gruppe/ })).toBeVisible();

    // The select of the row offers the group of the tenant of the device, and no other.
    const row = page.locator('tr', { hasText: DEVICE_ID });
    const groupSelect = row.locator('.device-edit select');
    await expect(groupSelect.locator('option')).toHaveText(['Keine Gruppe', 'Werkstatt Nord']);

    // Assigning the group writes it into the chain and into the row of the device.
    await groupSelect.selectOption(groupId);
    await expect(page.getByRole('status')).toContainText('wurde aktualisiert');
    const written = await asApp((client) =>
      client.query('SELECT group_id FROM device WHERE rustdesk_id = $1', [DEVICE_ID]),
    );
    expect(written.rows[0].group_id).toBe(groupId);

    await page.close();
    await context.close();
  });

  test('der Weg von der Geräteseite führt in die Liste des Mandanten und der Gruppe', async ({ browser }) => {
    const context = await newContext(browser);
    const page = await context.newPage();
    await plugInKey(page);
    await registerWithWord(page, await invitation('Admin Weg', 'admin'));

    const own = await asApp((client) =>
      client.query("INSERT INTO tenant (kind, name, contract_status) VALUES ('customer', 'Weg GmbH', 'active') RETURNING id"),
    );
    const tenantId = own.rows[0].id;
    const group = await asApp((client) =>
      client.query('INSERT INTO device_group (tenant_id, name, sort_order) VALUES ($1, $2, 0) RETURNING id', [tenantId, 'WegGruppe']),
    );
    const groupId = group.rows[0].id;

    await deviceMessage('/api/heartbeat', { id: DEVICE_ID, uuid: DEVICE_UUID, ver: '1.5.3' });
    await deviceMessage('/api/sysinfo', { id: DEVICE_ID, uuid: DEVICE_UUID, hostname: 'WEG-PC', os: 'Windows 11' });
    await asApp((client) =>
      client.query("UPDATE device SET state = 'active', tenant_id = $1 WHERE rustdesk_id = $2", [tenantId, DEVICE_ID]),
    );
    await asApp((client) =>
      client.query('UPDATE device SET group_id = $1 WHERE rustdesk_id = $2', [groupId, DEVICE_ID]),
    );
    const device = await asApp((client) =>
      client.query('SELECT id FROM device WHERE rustdesk_id = $1', [DEVICE_ID]),
    );

    await page.goto(`${WITH_RULE}/geraete/${device.rows[0].id}`);
    const weg = page.getByRole('navigation', { name: 'Weg' });

    // The tenant of the breadcrumb filters the list.
    await weg.getByRole('link', { name: 'Weg GmbH' }).click();
    await expect(page).toHaveURL(new RegExp(`/geraete\\?tenant=${tenantId}`));
    await expect(page.locator('.device-toolbar').getByLabel('Mandant')).toHaveValue(tenantId);
    await expect(page.getByRole('heading', { level: 2, name: /Gerätebestand \(1 von \d+\)/ })).toBeVisible();

    // The group of the breadcrumb stands in the tree.
    await page.goto(`${WITH_RULE}/geraete/${device.rows[0].id}`);
    await weg.getByRole('link', { name: 'WegGruppe' }).click();
    await expect(page).toHaveURL(new RegExp(`/geraete\\?group=${groupId}`));
    await expect(page.locator('.device-folder-tree').getByRole('button', { name: 'WegGruppe (1)' })).toBeVisible();
    await expect(page.getByRole('heading', { level: 2, name: /Gerätebestand \(1 von \d+\)/ })).toBeVisible();

    await page.close();
    await context.close();
  });
});
