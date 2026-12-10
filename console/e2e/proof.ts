import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type Locator, type Page } from '@playwright/test';
import { logOf } from './harness';

const PROOF_ROOT = join(fileURLToPath(new URL('../../docs/qa_visual_proof', import.meta.url)));
export const DASHBOARD_DIR = join(PROOF_ROOT, 'stage3_dashboard');
export const VR_DIR = join(PROOF_ROOT, 'stage3_vr_command_center');
export const SESSIONS_DIR = join(PROOF_ROOT, 'wave3_sitzungen');
export const SSO_LINKS_DIR = join(PROOF_ROOT, 'wave4_sso_verknuepfung');
export const DEVICE_EXPORT_DIR = join(PROOF_ROOT, 'wave5_geraete_export');
export const BATCH_DIR = join(PROOF_ROOT, 'wave6_geraete_sammel');
export const DEVICE_DETAIL_DIR = join(PROOF_ROOT, 'wave6_geraete_detail');
export const UNASSIGN_DIR = join(PROOF_ROOT, 'wave7_geraete_unassign');

export function ensureProofDirs(): void {
  mkdirSync(DASHBOARD_DIR, { recursive: true });
  mkdirSync(VR_DIR, { recursive: true });
  mkdirSync(SESSIONS_DIR, { recursive: true });
  mkdirSync(SSO_LINKS_DIR, { recursive: true });
  mkdirSync(DEVICE_EXPORT_DIR, { recursive: true });
  mkdirSync(BATCH_DIR, { recursive: true });
  mkdirSync(DEVICE_DETAIL_DIR, { recursive: true });
  mkdirSync(UNASSIGN_DIR, { recursive: true });
}

// What no page of this console may produce while a test looks at it: script errors, CSP reports and answers
// from the server that failed. A status code in `expectedStatuses` is one the test provokes on purpose.
export function errorWatch() {
  const consoleErrors: string[] = [];
  const cspErrors: string[] = [];
  const server500s: string[] = [];
  const pageErrors: string[] = [];
  const expectedStatuses: number[] = [];

  const attach = (page: Page) => {
    page.on('console', (msg) => {
      if (msg.type() !== 'error') return;
      const text = msg.text();
      if (text.includes('Content Security Policy')) cspErrors.push(text);
      if (expectedStatuses.some((status) => text.includes(`status of ${status}`))) return;
      consoleErrors.push(text);
    });
    page.on('response', async (res) => {
      if (res.status() < 500) return;
      let body = '';
      try {
        body = (await res.text()).slice(0, 300);
      } catch {}
      server500s.push(`${res.status()} ${res.url()} -> ${body}`);
    });
    page.on('pageerror', (err) => pageErrors.push(err.message));
  };

  const expectClean = async () => {
    const serverLog = server500s.length > 0 ? await logOf(3100) : '';
    expect(server500s, `500 responses: ${server500s.join('; ')}\nServer log:\n${serverLog}`).toEqual([]);
    expect(cspErrors, `CSP errors: ${cspErrors.join('; ')}`).toEqual([]);
    expect(consoleErrors, `Console errors: ${consoleErrors.join('; ')}`).toEqual([]);
    expect(pageErrors, `Page errors: ${pageErrors.join('; ')}`).toEqual([]);
  };

  return { attach, expectedStatuses, expectClean };
}

export async function assertCleanLayout(page: Page, selectors: string[], label: string): Promise<void> {
  const result = await page.evaluate((sels) => {
    const doc = document.documentElement;
    const boxes: ({ sel: string } & DOMRect)[] = [];
    for (const sel of sels) {
      const el = document.querySelector(sel);
      if (!el) continue;
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) boxes.push({ sel, ...r });
    }

    const overlaps: string[] = [];
    for (let i = 0; i < boxes.length; i += 1) {
      for (let j = i + 1; j < boxes.length; j += 1) {
        const a = boxes[i];
        const b = boxes[j];
        const interX = Math.min(a.right, b.right) - Math.max(a.left, b.left);
        const interY = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
        if (interX > 2 && interY > 2) overlaps.push(`${a.sel} overlaps ${b.sel}`);
      }
    }

    // The stylesheet clips sideways overflow (overflow-x: clip), so scrollWidth stays quiet while content is cut
    // off. Measure the boxes instead; inside a table that scrolls sideways or the one-line bar of camera views the
    // width is the point of the element.
    const escaped = Array.from(document.querySelectorAll<HTMLElement>('body *'))
      .filter((el) => {
        const r = el.getBoundingClientRect();
        const exempt = el.closest('.table-scroll, .xr-preset-bar, svg, canvas, [hidden], [aria-hidden="true"]') !== null;
        return !exempt && r.width > 0 && r.height > 0 && (r.right > doc.clientWidth + 1 || r.left < -1);
      })
      .slice(0, 8)
      .map((el) => {
        const r = el.getBoundingClientRect();
        return `${el.tagName.toLowerCase()}.${Array.from(el.classList).join('.')} ${Math.round(r.left)}..${Math.round(r.right)}`;
      });
    // A figure of a strip: the label stands above the value, the value is one line, and a caption is whole or not
    // shown. On this the pages agree from the phone up to the widest strip. One figure is the exception, on a
    // phone: where a count leaves one, the first one leads with its name on the left and its figure on the right,
    // both on one line.
    const phone = window.matchMedia('(max-width: 720px)').matches;
    const figures = Array.from(document.querySelectorAll<HTMLElement>('.kpi-grid .kpi-card'))
      .map((card) => {
        const label = card.querySelector('.kpi-label')?.getBoundingClientRect();
        const value = card.querySelector<HTMLElement>('.kpi-value');
        const meta = card.querySelector<HTMLElement>('.kpi-meta');
        const faults: string[] = [];
        if (!label || !value) faults.push('no label or no value');
        else {
          const box = value.getBoundingClientRect();
          const grid = card.parentElement;
          const leads = phone && grid !== null && card === grid.firstElementChild && grid.children.length % 2 === 1;
          const middle = (r: DOMRect): number => r.top + r.height / 2;
          if (leads
            ? label.right > box.left + 1 || Math.abs(middle(label) - middle(box)) > 4
            : label.bottom > box.top + 1) faults.push('label beside the value');
          if (box.height > parseFloat(getComputedStyle(value).lineHeight) + 1) faults.push('value over two lines');
        }
        if (meta && getComputedStyle(meta).display !== 'none' && meta.scrollWidth > meta.clientWidth + 1) {
          faults.push('caption cut');
        }
        return faults.length ? `${card.textContent?.trim()}: ${faults.join(', ')}` : '';
      })
      .filter(Boolean)
      .slice(0, 6);
    // A box to copy from breaks after a slash and between its words only: every piece between two slashes is one
    // unit (copy-box.tsx), whatever dashes it has, and so are a group of a checksum and a placeholder. A line that
    // ends inside a text node, between two characters that are not a space, says where.
    const brokenWords = Array.from(document.querySelectorAll<HTMLElement>('pre[tabindex]'))
      .map((box) => {
        const range = document.createRange();
        const lineOf = (node: Text, k: number): number => {
          range.setStart(node, k);
          range.setEnd(node, k + 1);
          return range.getClientRects()[0]?.top ?? 0;
        };
        const walker = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          if (!(node instanceof Text)) continue;
          for (let k = 1; k < node.length; k += 1) {
            if (lineOf(node, k) <= lineOf(node, k - 1) + 1 || /\s/.test(node.data[k - 1])) continue;
            const name = box.parentElement?.getAttribute('aria-label') ?? 'box';
            return `${name}: …${node.data.slice(Math.max(0, k - 14), k)}|${node.data.slice(k, k + 8)}…`;
          }
        }
        return '';
      })
      .filter(Boolean)
      .slice(0, 4);
    return {
      overflowX: doc.scrollWidth > doc.clientWidth,
      scrollWidth: doc.scrollWidth,
      clientWidth: doc.clientWidth,
      overlaps,
      escaped,
      figures,
      brokenWords,
    };
  }, selectors);

  expect(result.overflowX, `${label}: Horizontal overflow (${result.scrollWidth} > ${result.clientWidth})`).toBe(false);
  expect(result.overlaps, `${label}: Overlaps ${result.overlaps.join('; ')}`).toEqual([]);
  expect(result.escaped, `${label}: Cut off at the viewport edge: ${result.escaped.join(' | ')}`).toEqual([]);
  expect(result.figures, `${label}: Figures of a strip: ${result.figures.join(' | ')}`).toEqual([]);
  expect(result.brokenWords, `${label}: A word cut in two in a box to copy from: ${result.brokenWords.join(' | ')}`).toEqual([]);
}

type Anchor = { nx: number; ny: number };

// The room publishes its hit anchors on every frame of a camera movement; two equal readings in a row mean the
// camera stands.
export async function settledAnchors(page: Page, canvas: Locator): Promise<Record<string, Anchor>> {
  const read = async (): Promise<Record<string, Anchor>> =>
    JSON.parse((await canvas.getAttribute('data-hit-anchors')) ?? '{}') as Record<string, Anchor>;
  let anchors = await read();
  for (let i = 0; i < 10; i += 1) {
    await page.waitForTimeout(400);
    const next = await read();
    const settled = JSON.stringify(next) === JSON.stringify(anchors);
    anchors = next;
    if (settled) break;
  }
  return anchors;
}

// A page longer than the screen gets two pictures: what the first screen shows, then everything.
export async function shoot(
  page: Page,
  dir: string,
  name: string,
  selectors: string[],
  { fold = true }: { fold?: boolean } = {},
): Promise<void> {
  const { width, height } = page.viewportSize() ?? { width: 0, height: 0 };
  const kind = width === 390 ? 'mobile' : 'desktop';
  await assertCleanLayout(page, selectors, `${name}-${kind}`);
  // The self-hosted typeface swaps in once loaded; a picture taken earlier shows the fallback font.
  await page.evaluate(async () => {
    await document.fonts.ready;
  });
  // Clicks on the page may have scrolled it; the first screen is the one at the top.
  await page.evaluate(() => window.scrollTo(0, 0));
  const taller = await page.evaluate(() => document.documentElement.scrollHeight > window.innerHeight);
  if (taller && fold) await page.screenshot({ path: join(dir, `${name}-fold-${width}x${height}.png`) });
  await page.screenshot({ path: join(dir, `${name}-${kind}-${width}.png`), fullPage: true });
}
