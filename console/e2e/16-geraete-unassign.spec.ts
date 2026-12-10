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
import { UNASSIGN_DIR, ensureProofDirs, shoot } from './proof';

// What every page of the console is built from: the head, the ways on, and the title of the page.
const SHELL = ['header', 'aside', 'main h1'];

// The device of the happy path and the one the guard refuses: names and identifiers of tests, RFC 5737 addresses.
const DEVICE = { rid: '420300001', uuid: Buffer.from('unassign-1').toString('base64'), name: 'UNASSIGN-01' };
const GUARDED = { rid: '420300002', uuid: Buffer.from('unassign-2').toString('base64'), name: 'GUARD-01' };
const TENANT = 'Unassign AG';

const NONCE = (letter: string): string => `${letter.repeat(8)}-1111-2222-3333-444455556666`;

// The console id of a device, found the way the page links to it.
const consoleIdOf = async (rid: string): Promise<string> =>
  (await asApp((client) => client.query<{ id: string }>('SELECT id FROM device WHERE rustdesk_id = $1', [rid]))).rows[0].id;

// A device that reports itself, then is assigned to the tenant of this wave: the stand the row shows the
// Zuruecknehmen button at.
const seedAssigned = async (device: { rid: string; uuid: string; name: string }): Promise<void> => {
  await deviceMessage('/api/heartbeat', { id: device.rid, uuid: device.uuid, ver: '1.5.3' });
  await deviceMessage('/api/sysinfo', { id: device.rid, uuid: device.uuid, hostname: device.name, os: 'Windows 11' });
  await asApp((client) =>
    client.query(
      `WITH t AS (INSERT INTO tenant (kind, name, contract_status) VALUES ('customer', $1, 'active') RETURNING id)
       UPDATE device SET state = 'active', tenant_id = (SELECT id FROM t) WHERE rustdesk_id = $2`,
      [TENANT, device.rid],
    ),
  );
};

test.beforeAll(async ({ browser }) => {
  ensureProofDirs();
  await ensureOwner(browser);
});

// A manager of the console: only this role may take an assignment back.
const admin = async (browser: Parameters<typeof newContext>[0], name: string) => {
  const context = await newContext(browser);
  const page = await context.newPage();
  await plugInKey(page);
  await registerWithWord(page, await invitation(name, 'admin'));
  return { context, page };
};

test('geraete_unassignTakesTheAssignmentBackWithBothDisclosures', async ({ browser }) => {
  const { page } = await admin(browser, 'Admin Zuruecknehmen');
  await seedAssigned(DEVICE);

  await page.goto(`${WITH_RULE}/geraete`);
  await page.getByLabel('Suche').fill(DEVICE.name);
  const row = page.locator('tr', { hasText: DEVICE.name });
  const ask = row.getByRole('button', { name: 'Zurücknehmen' });
  await expect(ask).toBeVisible();

  // The question at an active device (AT-W7-27): it says where the assignment goes, what the device becomes,
  // the monitoring silence, and the guard — but nothing of the lock, for the device carries none.
  await ask.click();
  const question = page.getByRole('group', { name: 'Bestätigung erforderlich' });
  await expect(question).toContainText(`„${DEVICE.name}“ (${DEVICE.rid}) an ${TENANT} · Kunden-Zone`);
  await expect(question).toContainText('zurücknehmen?');
  await expect(question).toContainText('Das Gerät ist danach wartend, kann neu zugeordnet werden und meldet keine Sitzungsnachweise mehr.');
  await expect(question).toContainText('Hat das Gerät bereits Sitzungen geführt');
  await expect(question).not.toContainText('War es gesperrt');
  await expect(question.getByRole('button', { name: 'Zurücknehmen' })).toBeFocused();

  // The proof in pictures while the question of the active device stands (AT-W7-22).
  const viewports: [number, number][] = [[1440, 900], [1280, 800], [390, 844]];
  for (const [width, height] of viewports) {
    await page.setViewportSize({ width, height });
    await shoot(page, UNASSIGN_DIR, 'unassign-rueckfrage-aktiv', SHELL);
  }
  await page.setViewportSize({ width: 1440, height: 900 });

  // The cancel hands the focus back to the button that asked (§4.7).
  await question.getByRole('button', { name: 'Abbrechen' }).click();
  await expect(question).toHaveCount(0);
  await expect(ask).toBeFocused();

  // Lock the device first: the question of a disabled device names the lock as well (AT-W7-27) — the
  // falsification reads the other way: a dialog silent about the lock fails.
  await row.getByRole('button', { name: 'Sperren' }).click();
  const lock = page.getByRole('group', { name: 'Bestätigung erforderlich' });
  await lock.getByRole('button', { name: 'Sperren' }).click();
  await expect(page.getByRole('status')).toContainText('gesperrt');
  await expect(row).toContainText('✕ Gesperrt');

  await ask.click();
  const lockQuestion = page.getByRole('group', { name: 'Bestätigung erforderlich' });
  await expect(lockQuestion).toContainText('War es gesperrt, wird auch die Sperre aufgehoben.');
  await expect(lockQuestion).toContainText('meldet keine Sitzungsnachweise mehr');

  // The answer of the step: the row waits again without a tenant, and the message names the entry (AT-W7-19).
  await lockQuestion.getByRole('button', { name: 'Zurücknehmen' }).click();
  await expect(page.getByRole('status')).toContainText('Zuordnung von Gerät');
  await expect(page.getByRole('status')).toContainText('zurückgenommen (Protokoll-Eintrag #');
  await expect(row).toContainText('◐ Wartend');
  await expect(ask).toHaveCount(0);
  await expect(row.getByLabel(`Mandant für ${DEVICE.rid}`)).toBeVisible();

  // The proof in pictures while the result stands: three viewports (AT-W7-22).
  for (const [width, height] of viewports) {
    await page.setViewportSize({ width, height });
    await shoot(page, UNASSIGN_DIR, 'unassign-ergebnis', SHELL);
  }
  await page.setViewportSize({ width: 1440, height: 900 });

  // The detail page stays read-only and the history names the entry with its effect (AT-W7-21). Two steps
  // of the feature stand in the chain, newest first: the unassignment and the lock in between — the seed
  // put the assignment straight into the row, so the chain holds exactly what this wave's steps wrote.
  const device = await consoleIdOf(DEVICE.rid);
  await page.goto(`${WITH_RULE}/geraete/${device}`);
  const history = page.getByRole('region', { name: 'Verwaltungsverlauf' });
  const historyRows = history.locator('tbody tr');
  await expect(historyRows).toHaveCount(2);
  await expect(historyRows.first()).toContainText('Zuordnung zurückgenommen');
  await expect(historyRows.first()).toContainText('wirksam');
  await expect(historyRows.first()).toContainText(DEVICE.rid);
  await expect(historyRows.nth(1)).toContainText('Gerät gesperrt');
  await expect(page.getByRole('button', { name: 'Freigeben' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Sperren' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Zurücknehmen' })).toHaveCount(0);
  await expect(page.locator('form')).toHaveCount(0);

  // The proof of the detail page with the new entry in its history.
  await shoot(page, UNASSIGN_DIR, 'unassign-detail', SHELL);
});

test('geraete_unassignRefusesWhenTheChainHoldsSessions', async ({ browser }) => {
  const { page } = await admin(browser, 'Admin Zuruecknehmen Wächter');
  await seedAssigned(GUARDED);
  // A remote session of this device: the guard of the wave reads it from the chain (§4.2).
  await deviceMessage('/api/audit/conn', {
    id: GUARDED.rid, uuid: GUARDED.uuid, conn_id: '853', session_id: '0',
    nonce: NONCE('c'), action: 'new', type: '0', primary_auth: '1',
  });
  await deviceMessage('/api/audit/conn', {
    id: GUARDED.rid, uuid: GUARDED.uuid, conn_id: '853', session_id: '0',
    nonce: NONCE('d'), action: 'close', type: '0', primary_auth: '1',
  });

  await page.goto(`${WITH_RULE}/geraete`);
  await page.getByLabel('Suche').fill(GUARDED.name);
  const row = page.locator('tr', { hasText: GUARDED.name });
  await row.getByRole('button', { name: 'Zurücknehmen' }).click();
  const question = page.getByRole('group', { name: 'Bestätigung erforderlich' });
  await question.getByRole('button', { name: 'Zurücknehmen' }).click();

  // The refusal, as a clear sentence on the page (§4.7, B7-03): the guard names the evidence and the way out.
  // The alert of the list panel alone: the route announcer speaks with the same role.
  const alert = page.getByRole('region', { name: 'Geräteliste und Filter' }).getByRole('alert');
  await expect(alert).toContainText('Dieses Gerät hat Verbindungsnachweise in der Protokollkette.');
  await expect(alert).toContainText('Gerät stattdessen sperren');

  // The refusal leaves the row as it was, and the focus back at its button (§4.7, SPEC_WALL §3.1).
  await expect(row).toContainText('● Online');
  await expect(row.getByRole('button', { name: 'Zurücknehmen' })).toBeFocused();

  // The refusal wrote no entry, and the seed put the assignment straight into the row: the history of the
  // device stays empty (§4.2) — the page says so in one sentence where the table of entries would stand.
  const device = await consoleIdOf(GUARDED.rid);
  await page.goto(`${WITH_RULE}/geraete/${device}`);
  const history = page.getByRole('region', { name: 'Verwaltungsverlauf' });
  await expect(history.getByText('Noch keine Protokolleinträge für dieses Gerät.')).toBeVisible();
});
