import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// The sign-in page is open to everybody. It names the ways in that this server has and nothing about the setup of the
// server, and it calls the credential a Passkey from the first word on.
const dir = path.dirname(fileURLToPath(import.meta.url));

describe('the sign-in page', () => {
  const card = readFileSync(path.join(dir, 'sign-in.tsx'), 'utf8');
  const page = readFileSync(path.join(dir, '../app/anmeldung/page.tsx'), 'utf8');

  it('saysNothingAboutTheSetupOfTheServer', () => {
    expect(`${card}${page}`).not.toMatch(/Umgebungsvariable|Entra|ADFS|OIDC/);
  });

  it('callsTheCredentialAPasskeyThroughout', () => {
    expect(`${card}${page}`).not.toMatch(/Schlüssel/);
  });
});
