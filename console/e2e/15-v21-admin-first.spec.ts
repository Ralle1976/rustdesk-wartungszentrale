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
import { shoot } from './proof';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdirSync } from 'node:fs';

const V21_DIR = join(fileURLToPath(new URL('../../docs/qa_visual_proof/v21_admin_first', import.meta.url)));

export function ensureV21Dirs(): void {
  mkdirSync(join(V21_DIR, 'desktop'), { recursive: true });
  mkdirSync(join(V21_DIR, 'mobile'), { recursive: true });
}

// The tenant and the group of this spec: the tree of the page names them. The run shares its database with the
// other specs, whose devices and groups stand in the same tree.
const TENANT = 'V21 Kunde';
const GROUP = 'V21 Gruppe';

test.describe('V2.1 Admin-First Live-Schaltzentrale', () => {
  test.beforeAll(async ({ browser }) => {
    ensureV21Dirs();
    await ensureOwner(browser);
    // The tenant and the group are made once for the whole file: a second one of the same name would stand twice in
    // the tree of the page.
    await asApp(async (client) => {
      const tenant = await client.query(
        "INSERT INTO tenant (kind, name, contract_status) VALUES ('customer', $1, 'active') RETURNING id",
        [TENANT],
      );
      await client.query('INSERT INTO device_group (tenant_id, name, sort_order) VALUES ($1, $2, 0)', [
        tenant.rows[0].id,
        GROUP,
      ]);
    });
  });

  const DEVICE_ID = '420100001';
  const DEVICE_UUID = 'd2F2ZTUtZ2VyYWV0ZS12MTE';

  const seed = async (id: string, uuid: string, hostname: string): Promise<void> => {
    await deviceMessage('/api/heartbeat', { id, uuid, ver: '1.5.3' });
    await deviceMessage('/api/sysinfo', { id, uuid, hostname, os: 'Windows 11' });
    await asApp((client) =>
      client.query(
        `UPDATE device SET state = 'active',
           tenant_id = (SELECT id FROM tenant WHERE kind = 'customer' AND name = $1),
           group_id = (SELECT id FROM device_group WHERE name = $2)
         WHERE rustdesk_id = $3`,
        [TENANT, GROUP, id],
      ),
    );
  };

  test('v21_groupsAliasNotesAndConnect', async ({ browser }) => {
    const context = await newContext(browser);
    const page = await context.newPage();
    const errors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error' && !msg.text().includes('Failed to load resource')) errors.push(msg.text());
    });

    await plugInKey(page);
    await registerWithWord(page, await invitation('Admin V21', 'admin'));
    await seed(DEVICE_ID, DEVICE_UUID, 'V21-RECHNER');

    await page.goto(`${WITH_RULE}/geraete`);
    await expect(page.getByRole('heading', { level: 1, name: 'Geräte', exact: true })).toBeVisible();

    // Der Ordnerbaum zeigt die Firma und das Gerät. Die Zahl der Wurzel zählt alle Geräte der Datenbank des
    // Laufs, die die Spezifikationen teilen; die Gruppe dieser Spezifikation zählt ihre eigenen Geräte.
    const tree = page.locator('.device-folder-tree');
    await expect(tree.getByRole('button', { name: /^Alle Firmen \(\d+\)$/ })).toBeVisible();
    await expect(tree.getByRole('button', { name: /^V21 Gruppe \([1-9]\d*\)$/ })).toBeVisible();

    // Die Zeile des Geräts dieser Spezifikation: die Liste zeigt alle Geräte der Datenbank des Laufs.
    const row = page.locator('tr', { hasText: DEVICE_ID });

    // Die rustdesk://-Verbindung steht für ein aktives Gerät (wenn online).
    const connectLink = row.getByRole('link', { name: 'Verbinden' });
    if (await connectLink.isVisible()) {
      await expect(connectLink).toHaveAttribute('href', `rustdesk://${DEVICE_ID}`);
    }

    // Die Kopier-Schaltfläche steht neben der ID.
    await expect(row.getByRole('button', { name: `ID ${DEVICE_ID} kopieren` })).toBeVisible();

    // Alias und Notiz bearbeiten.
    const aliasInput = row.getByLabel('Alias');
    await aliasInput.click();
    await aliasInput.fill('Büro-PC');
    await aliasInput.blur();

    const notizInput = row.getByLabel('Notiz');
    await notizInput.click();
    await notizInput.fill('Wartung am Freitag');
    await notizInput.blur();

    await expect(page.getByRole('status')).toContainText('wurde aktualisiert');

    // Auf die Detailseite klicken.
    await row.getByRole('link', { name: 'V21-RECHNER' }).click();
    await expect(page.getByRole('heading', { name: 'V21-RECHNER' })).toBeVisible();

    // Breadcrumb auf der Detailseite.
    await expect(page.getByRole('navigation', { name: 'Weg' }).getByRole('link', { name: 'Geräte' })).toBeVisible();

    await page.close();
    await context.close();

    expect(errors, `Console errors: ${errors.join('; ')}`).toEqual([]);
  });

  test('v21_responsiveMobileAndDesktop', async ({ browser }) => {
    // Desktop 1440x900.
    const desktop = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await desktop.newPage();
    await plugInKey(page);
    await registerWithWord(page, await invitation('Admin V21 Desktop', 'admin'));
    await seed(DEVICE_ID, DEVICE_UUID, 'V21-DESKTOP');

    await page.goto(`${WITH_RULE}/geraete`);
    await expect(page.getByRole('heading', { level: 1, name: 'Geräte', exact: true })).toBeVisible();
    await shoot(page, join(V21_DIR, 'desktop'), 'geraete', ['header', 'aside', 'main']);
    await page.close();
    await desktop.close();

    // Mobile 393x852.
    const mobile = await browser.newContext({ viewport: { width: 393, height: 852 } });
    const mpage = await mobile.newPage();
    await plugInKey(mpage);
    await registerWithWord(mpage, await invitation('Admin V21 Mobile', 'admin'));
    await seed('420100002', 'd2F2ZTUtZ2VyYWV0ZS12MTI', 'V21-MOBILE');

    await mpage.goto(`${WITH_RULE}/geraete`);
    await expect(mpage.getByRole('heading', { level: 1, name: 'Geräte', exact: true })).toBeVisible();

    // Auf Mobile klappt die Navigation hinter den Menü-Button.
    await mpage.getByRole('button', { name: /Menü/ }).click();
    await expect(mpage.getByRole('link', { name: 'Geräte' })).toBeVisible();

    await shoot(mpage, join(V21_DIR, 'mobile'), 'geraete', ['header', 'aside', 'main']);
    await mpage.close();
    await mobile.close();
  });
});
