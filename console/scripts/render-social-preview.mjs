#!/usr/bin/env node
/**
 * Renders docs/showcase/social-preview-1280x640.png — the picture GitHub shows when the repository is
 * shared. It is 1280x640 because that is the size GitHub asks for, and it is drawn here rather than in a
 * graphics program so that it can be made again from the repository: the colours and the typeface are the
 * ones the console uses.
 *
 *   npm --prefix console run showcase:preview
 *
 * The typeface is embedded as base64, so the picture needs no network and no installed font.
 */
import { readFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..');
const FONTS = join(ROOT, 'public', 'fonts');
const OUT = join(ROOT, '..', 'docs', 'showcase', 'social-preview-1280x640.png');

const font = (file) => `data:font/woff2;base64,${readFileSync(join(FONTS, file)).toString('base64')}`;

const FACES = [
  ['sans', 'ibm-plex-sans-400.woff2', 400],
  ['sans', 'ibm-plex-sans-600.woff2', 600],
  ['sans', 'ibm-plex-sans-700.woff2', 700],
  ['mono', 'ibm-plex-mono-400.woff2', 400],
  ['mono', 'ibm-plex-mono-600.woff2', 600],
]
  .map(([family, file, weight]) => `@font-face{font-family:"Plex ${family}";src:url(${font(file)}) format("woff2");font-weight:${weight};font-display:block}`)
  .join('\n');

// Three rows of the device list: what the console shows, reduced to what a reader sees at a glance.
const ROWS = [
  ['410200301', 'BERLIN-CAD-01', 'Windows 11 Enterprise', 'online'],
  ['410200302', 'MUNICH-SRV-02', 'Ubuntu 24.04 LTS', 'online'],
  ['410200303', 'HAMBURG-EMP-07', 'Windows 10 Pro', 'unreachable'],
];

const CHIPS = ['Passkey & OIDC-SSO', 'Hash-verkettetes Audit-Ledger', 'Native Windows 1-Klick', 'Linux in einem Befehl'];

const html = `<!doctype html>
<html lang="de"><head><meta charset="utf-8"><style>
${FACES}
*{box-sizing:border-box;margin:0;padding:0}
html,body{width:1280px;height:640px;overflow:hidden}
body{
  background:#0b0f17;color:#f1f5f9;font-family:"Plex sans",system-ui,sans-serif;
  position:relative;
  background-image:
    radial-gradient(900px 480px at 88% 8%, rgba(34,211,238,.16), transparent 62%),
    radial-gradient(700px 420px at 8% 100%, rgba(16,185,129,.10), transparent 60%),
    linear-gradient(180deg,#0b0f17,#0a0e15);
}
.grid{position:absolute;inset:0;
  background-image:linear-gradient(rgba(36,50,72,.42) 1px,transparent 1px),linear-gradient(90deg,rgba(36,50,72,.42) 1px,transparent 1px);
  background-size:64px 64px;
  mask-image:radial-gradient(760px 460px at 30% 40%,#000 0%,transparent 78%);
  -webkit-mask-image:radial-gradient(760px 460px at 30% 40%,#000 0%,transparent 78%);
}
.stage{position:relative;height:100%;padding:56px 64px;display:flex;gap:40px;align-items:center}
.left{flex:1 1 auto;min-width:0}
.badge{display:inline-flex;align-items:center;gap:10px;padding:7px 13px;border:1px solid #334766;border-radius:999px;
  background:rgba(22,31,48,.72);font-size:13px;font-weight:600;letter-spacing:.04em;text-transform:uppercase;color:#94a3b8}
.dot{width:8px;height:8px;border-radius:50%;background:#10b981;box-shadow:0 0 0 4px rgba(16,185,129,.16)}
h1{margin-top:22px;font-size:57px;line-height:1.03;letter-spacing:-.025em;font-weight:700}
h1 em{font-style:normal;color:#22d3ee}
.lede{margin-top:18px;max-width:610px;font-size:19px;line-height:1.5;color:#94a3b8}
.lede b{color:#f1f5f9;font-weight:600}
.chips{margin-top:26px;display:grid;grid-template-columns:max-content max-content;gap:9px;justify-content:start;max-width:640px}
.chip{font-size:13.5px;font-weight:600;color:#cfe3ef;padding:7px 12px;border-radius:8px;
  border:1px solid rgba(34,211,238,.26);background:rgba(34,211,238,.08)}
.foot{margin-top:30px;font-family:"Plex mono",monospace;font-size:14px;color:#94a3b8;letter-spacing:.01em}
.foot span{color:#22d3ee}

/* The console window: the same colours as the application, a device list in miniature. */
.window{width:430px;flex:0 0 430px;border:1px solid #334766;border-radius:14px;overflow:hidden;
  background:linear-gradient(180deg,#161f30,#111827);box-shadow:0 28px 64px rgba(2,6,23,.62)}
.bar{display:flex;align-items:center;gap:7px;padding:11px 14px;border-bottom:1px solid #243248;background:rgba(15,22,36,.9)}
.bar i{width:9px;height:9px;border-radius:50%;background:#334766;display:block}
.bar .name{margin-left:8px;font-family:"Plex mono",monospace;font-size:11.5px;color:#94a3b8}
.nav{display:flex;gap:14px;padding:10px 14px;border-bottom:1px solid #243248;font-size:12.5px;font-weight:600;color:#94a3b8}
.nav .on{color:#22d3ee}
table{width:100%;border-collapse:collapse}
th{font-size:10.5px;letter-spacing:.09em;text-transform:uppercase;color:#94a3b8;text-align:left;
  padding:11px 14px 8px;font-weight:600;border-bottom:1px solid #243248}
td{padding:11px 14px;border-bottom:1px solid rgba(36,50,72,.66);font-size:12.5px;color:#f1f5f9;white-space:nowrap}
tr:last-child td{border-bottom:0}
td.id{font-family:"Plex mono",monospace;color:#94a3b8;font-size:12px}
td.os{color:#94a3b8}
.pill{display:inline-block;padding:2px 8px;border-radius:999px;font-size:11px;font-weight:600}
.ok{color:#10b981;background:rgba(16,185,129,.13);border:1px solid rgba(16,185,129,.3)}
.off{color:#f59e0b;background:rgba(245,158,11,.12);border:1px solid rgba(245,158,11,.3)}
.note{margin-top:12px;font-size:11.5px;color:#64748b;font-family:"Plex mono",monospace;padding-left:2px}
</style></head>
<body>
<div class="grid"></div>
<div class="stage">
  <div class="left">
    <div class="badge"><span class="dot"></span>Apache-2.0 · selbst gehostet</div>
    <h1>RustDesk<br><em>Wartungszentrale</em></h1>
    <p class="lede">Die Verwaltungsschicht, die dem offenen RustDesk-Server fehlt:
      <b>Passkey &amp; SSO</b>, <b>Audit-Ledger</b>, <b>1-Klick-Ausrollung</b> für Windows und Linux.</p>
    <div class="chips">${CHIPS.map((chip) => `<span class="chip">${chip}</span>`).join('')}</div>
    <div class="foot">github.com/Ralle1976/<span>rustdesk-wartungszentrale</span></div>
  </div>
  <div class="window">
    <div class="bar"><i></i><i></i><i></i><span class="name">wartungszentrale / geraete</span></div>
    <div class="nav"><span class="on">Geräte</span><span>Audit</span><span>Benutzer</span><span>Server</span></div>
    <table>
      <thead><tr><th>ID</th><th>Gerät</th><th>Status</th></tr></thead>
      <tbody>
      ${ROWS.map(([id, host, os, state]) => `<tr>
        <td class="id">${id}</td>
        <td>${host}<div class="note" style="margin:2px 0 0">${os}</div></td>
        <td><span class="pill ${state === 'online' ? 'ok' : 'off'}">${state === 'online' ? 'online' : 'nicht erreichbar'}</span></td>
      </tr>`).join('')}
      </tbody>
    </table>
  </div>
</div>
</body></html>`;

mkdirSync(dirname(OUT), { recursive: true });
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 640 }, deviceScaleFactor: 1 });
await page.setContent(html, { waitUntil: 'load' });
await page.evaluate(() => document.fonts.ready);
await page.screenshot({ path: OUT });
await browser.close();
console.log(`written: ${OUT}`);
