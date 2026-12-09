import { expect, test } from '@playwright/test';
import { WITH_RULE, asApp, ensureOwner, invitation, newContext, plugInKey, registerWithWord } from './harness';
import { SSO_LINKS_DIR, ensureProofDirs, errorWatch, shoot } from './proof';

// The domain links of the persons seeded below, as the SSO callback would have written them.
const PROVIDER = 'Microsoft Entra ID';
const ISSUER = 'https://idp.corp.test/v2.0';

test.beforeAll(async ({ browser }) => {
  ensureProofDirs();
  await ensureOwner(browser);
});

test('ssoLinks_withdrawAndRestoreInTheUsersPage', async ({ browser }) => {
  const watch = errorWatch();
  const context = await newContext(browser);
  const page = await context.newPage();
  watch.attach(page);

  // An admin of this run: the registration signs in with a fresh confirmation, which the page asks for.
  await plugInKey(page);
  await registerWithWord(page, await invitation('Admin Domäne', 'admin'));

  // Three links: an owner (protected), a person with an open setup word (withdrawable), a person without any way
  // back except this link (the page refuses and says why).
  await asApp(async (client) => {
    await client.query(
      `WITH p AS (
         INSERT INTO person (name, role, state, created_at)
         VALUES ('Domäne Weber', 'technician', 'active', now()) RETURNING id
       ), w AS (
         INSERT INTO invitation (kind, person_id, word_hash, created_at, expires_at)
         SELECT 'invite', id, md5(random()::text) || md5(random()::text), now(), now() + interval '15 minutes' FROM p
       )
       INSERT INTO sso_identity (person_id, provider, issuer, external_subject, email, mapped_groups, created_at, last_login_at)
       SELECT id, $1, $2, 'sub-weber', 'weber@corp.test', '["Wartung-Admins"]', now(), now() FROM p`,
      [PROVIDER, ISSUER],
    );
    await client.query(
      `WITH p AS (
         INSERT INTO person (name, role, state, created_at)
         VALUES ('Domäne Solo', 'technician', 'active', now()) RETURNING id
       )
       INSERT INTO sso_identity (person_id, provider, issuer, external_subject, email, mapped_groups, created_at)
       SELECT id, $1, $2, 'sub-solo', 'solo@corp.test', '[]', now() FROM p`,
      [PROVIDER, ISSUER],
    );
    await client.query(
      `WITH p AS (
         SELECT id FROM person WHERE role = 'owner' LIMIT 1
       )
       INSERT INTO sso_identity (person_id, provider, issuer, external_subject, email, mapped_groups, created_at)
       SELECT id, $1, $2, 'sub-owner', 'owner@corp.test', '[]', now() FROM p`,
      [PROVIDER, ISSUER],
    );
  });

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${WITH_RULE}/benutzer`);
  await expect(page.getByRole('heading', { level: 1, name: 'Benutzer & Rollen' })).toBeVisible();

  const row = page.locator('tr', { hasText: 'Domäne Weber' });
  await expect(row.getByText(PROVIDER)).toBeVisible();
  await expect(row.getByText('Gruppen: Wartung-Admins')).toBeVisible();
  await expect(row.getByText(/^Login/)).toBeVisible();

  // The owner keeps the recovery code; the row shows the link without an action.
  const ownerRow = page.locator('tr', { hasText: 'Eigentümerin' });
  await expect(ownerRow.getByText(PROVIDER)).toBeVisible();
  await expect(ownerRow.getByRole('button')).toHaveCount(0);

  // A person whose only way in is this link is not cut off by the console: the button says why it waits.
  const soloRow = page.locator('tr', { hasText: 'Domäne Solo' });
  await expect(soloRow.getByText(/Letzter Weg hinein/)).toBeVisible();
  await expect(soloRow.getByRole('button', { name: /entziehen/i })).toBeDisabled();

  // Withdrawing asks first; "Abbrechen" leaves everything as it was and gives the focus back.
  const withdraw = row.getByRole('button', { name: /entziehen/i });
  const question = row.getByRole('group', { name: 'Bestätigung erforderlich' });
  await withdraw.click();
  await expect(question).toContainText('Domäne Weber');
  await expect(question).toContainText(PROVIDER);
  await expect(question).toContainText('Alle Sitzungen werden beendet');
  // The question opens with the focus on its answer, so the key that asked does not answer it as well.
  await expect(question.getByRole('button', { name: 'Entziehen', exact: true })).toBeFocused();
  await question.getByRole('button', { name: 'Abbrechen' }).click();
  await expect(question).toHaveCount(0);
  await expect(withdraw).toBeFocused();

  await withdraw.click();
  await question.getByRole('button', { name: 'Entziehen', exact: true }).click();
  await expect(page.getByText(/Domänen-Verknüpfung „Microsoft Entra ID“ von „Domäne Weber“ wurde entzogen/)).toBeVisible();
  await expect(page.getByText(/Keine Sitzung war offen\. \(Protokoll-Eintrag #\d+\)/)).toBeVisible();
  await expect(row.getByText('entzogen', { exact: true })).toBeVisible();
  await expect(row.getByText(/entzogen am/)).toBeVisible();

  const revoked = await asApp((client) =>
    client.query<{ revoked_at: Date | null }>(
      "SELECT revoked_at FROM sso_identity WHERE external_subject = 'sub-weber'",
    ),
  );
  expect(revoked.rows[0]?.revoked_at).not.toBeNull();

  // The picture of the withdrawn state: desktop, then the same page on a phone.
  await shoot(page, SSO_LINKS_DIR, 'benutzer-domlink-entzogen', ['header', 'aside', 'main h1']);
  await page.setViewportSize({ width: 390, height: 844 });
  await shoot(page, SSO_LINKS_DIR, 'benutzer-domlink-entzogen', ['header', 'aside', 'main h1']);
  await page.setViewportSize({ width: 1440, height: 900 });

  // Giving the link back needs no question: it only lifts the withdrawal.
  await row.getByRole('button', { name: /wiederherstellen/i }).click();
  await expect(page.getByText(/wurde wiederhergestellt \(Protokoll-Eintrag #\d+\)/)).toBeVisible();
  await expect(row.getByRole('button', { name: /entziehen/i })).toBeVisible();

  const restored = await asApp((client) =>
    client.query<{ revoked_at: Date | null }>(
      "SELECT revoked_at FROM sso_identity WHERE external_subject = 'sub-weber'",
    ),
  );
  expect(restored.rows[0]?.revoked_at).toBeNull();

  // Both steps stand in the chain, the withdrawal before the restoration.
  const entries = await asApp((client) =>
    client.query<{ art: string; nutzlast_canonical: string }>(
      "SELECT art, nutzlast_canonical FROM ledger_entry WHERE nutzlast_canonical LIKE '%sso_link_%' ORDER BY seq",
    ),
  );
  expect(entries.rows.map((entry) => JSON.parse(entry.nutzlast_canonical).type)).toEqual(['sso_link_revoke', 'sso_link_restore']);

  // A read-only role sees the links but no knobs, and the route refuses the action when it is called directly.
  const auditorWord = await invitation('Auditor Domäne', 'observer');
  const auditorContext = await newContext(browser);
  const auditorPage = await auditorContext.newPage();
  watch.attach(auditorPage);
  await plugInKey(auditorPage);
  await registerWithWord(auditorPage, auditorWord);
  await auditorPage.goto(`${WITH_RULE}/benutzer`);
  const auditorRow = auditorPage.locator('tr', { hasText: 'Domäne Weber' });
  await expect(auditorRow.getByText(PROVIDER)).toBeVisible();
  await expect(auditorRow.getByRole('button', { name: /entziehen|wiederherstellen/i })).toHaveCount(0);
  watch.expectedStatuses.push(403);
  const refused = await auditorPage.evaluate(async () => {
    const res = await fetch('/api/admin/users', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        action: 'revoke_sso',
        personId: '00000000-0000-4000-8000-000000000000',
        linkId: '00000000-0000-4000-8000-000000000001',
      }),
    });
    return res.status;
  });
  watch.expectedStatuses.pop();
  expect(refused).toBe(403);
  await auditorContext.close();

  await watch.expectClean();
  await context.close();
});
