import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// The pages that the framework shows by itself: the page of a path that does not exist and
// the page of an error in the build. They are part of the console: they speak German, and
// they carry no inline style, because the policy of the console allows no inline style.
const dir = path.dirname(fileURLToPath(import.meta.url));

describe('the pages of the framework', () => {
  for (const name of ['not-found.tsx', 'global-error.tsx']) {
    it(`${name}_speaksGermanAndCarriesNoInlineStyle`, () => {
      const source = readFileSync(path.join(dir, name), 'utf8');
      expect(source).not.toMatch(/style=\{/);
      expect(source).not.toMatch(/could not be found|couldn't load|Reload|Internal Server Error/);
      expect(source).toMatch(/<h1>/);
    });
  }

  it('not-found_leadsBackAndCarriesNoWarning', () => {
    // A path that does not exist is no state of the server to warn about: the badge stays neutral, and the way back is the overview.
    const source = readFileSync(path.join(dir, 'not-found.tsx'), 'utf8');
    expect(source).toContain('Zur Übersicht');
    expect(source).not.toMatch(/pill-warn/);
    // The address that failed comes from the header the proxy sets; a client cannot choose it.
    expect(source).toContain('REQUESTED_PATH');
  });

  it('global-error_bringsItsOwnDocumentInGerman', () => {
    // The page of an error replaces the root layout, so it brings its own html and body.
    const source = readFileSync(path.join(dir, 'global-error.tsx'), 'utf8');
    expect(source).toMatch(/lang="de"/);
    expect(source).toMatch(/<html/);
    expect(source).toMatch(/<body/);
  });
});
