#!/usr/bin/env node
/**
 * Deterministic, zero-dependency cross-platform builder for the combined
 * Windows + Linux RustDesk 1.5.3 customer package.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..', '..');

export const RUSTDESK_VERSION = '1.5.3';
export const WIN_BINARY_NAME = `rustdesk-${RUSTDESK_VERSION}-x86_64.exe`;
export const OFFICIAL_WIN_SHA256 = '523ba0efbf62a21739961b62c7daaffb44d3da86139c546b364fd4e1333ed249';
export const WIN_DOWNLOAD_URL = `https://github.com/rustdesk/rustdesk/releases/download/${RUSTDESK_VERSION}/${WIN_BINARY_NAME}`;
export const OUTPUT_ZIP_NAME = `RustDesk-Kundenpaket-Win-Linux-${RUSTDESK_VERSION}.zip`;
export const OUTPUT_SHA256_NAME = `${OUTPUT_ZIP_NAME}.sha256`;

// The server address and its public key are not part of the source. They are written into the
// scripts when the package is built, and the placeholders below are what is written over. A
// script that still carries a placeholder points at no server at all, so the builder refuses
// to pack such a script.
export const SERVER_PLACEHOLDER = '__RUSTDESK_SERVER__';
export const KEY_PLACEHOLDER = '__RUSTDESK_KEY__';
// The optional console (api server) and relay addresses are written in the same way. An
// empty value is legal: the client then derives both from the rendezvous host, which is
// the single-host setup.
export const API_PLACEHOLDER = '__RUSTDESK_API_SERVER__';
export const RELAY_PLACEHOLDER = '__RUSTDESK_RELAY_SERVER__';

// Fixed timestamp (2026-11-09 00:00:00) for byte-identical reproducible ZIP builds.
const FIXED_DOS_TIME = 0x0000;
const FIXED_DOS_DATE = ((2026 - 1980) << 9) | (11 << 5) | 9;

export const EXPECTED_ZIP_PATHS = [
  'LIESMICH.txt',
  'RustDesk-LICENCE.txt',
  'windows/Install-RustDesk.cmd',
  'windows/Install-RustDesk-Server.cmd',
  'windows/install-rustdesk.ps1',
  'windows/password.ps1',
  `windows/bin/${WIN_BINARY_NAME}`,
  'linux/install-rustdesk-linux.sh',
  'linux/Install-RustDesk-Workstation-Linux.sh',
  'linux/Install-RustDesk-Server-Linux.sh',
];

const FORBIDDEN_ZIP_PATTERNS = [
  /(^|\/)new-device\.txt$/i,
  /(^|\/)\.env(\.|$)/i,
  /(^|\/)tests(\/|$)/i,
  /\.test\./i,
  /\.mjs$/i,
  /build-combined-package/i,
  /README-COMBINED\.md$/i,
  /\.(deb|rpm|pkg\.tar\.zst)$/i,
];

function buildCrc32Table() {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[i] = c >>> 0;
  }
  return table;
}

const CRC32_TABLE = buildCrc32Table();

export function crc32(buffer) {
  let crc = 0xffffffff;
  for (let i = 0; i < buffer.length; i += 1) {
    crc = CRC32_TABLE[(crc ^ buffer[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export function sha256Hex(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex').toLowerCase();
}

// Writes the server address and its public key into a script. The placeholders are plain text
// without a line break, so the line endings of the script stay as they are.
export function substituteServerValues(text, { server, key, apiServer = '', relayServer = '' }) {
  return text
    .split(SERVER_PLACEHOLDER).join(server)
    .split(KEY_PLACEHOLDER).join(key)
    .split(API_PLACEHOLDER).join(apiServer)
    .split(RELAY_PLACEHOLDER).join(relayServer);
}

// The placeholders that are still in the text: a script with one of them points at no server.
export function findPlaceholders(text) {
  return [SERVER_PLACEHOLDER, KEY_PLACEHOLDER, API_PLACEHOLDER, RELAY_PLACEHOLDER]
    .filter((marker) => text.includes(marker));
}

export function generateLiesmichText() {
  return [
    `RustDesk-Kundenpaket (Windows & Linux, Version ${RUSTDESK_VERSION})`,
    '================================================================',
    '',
    'Dieses Paket richtet RustDesk fuer den Fernzugriff auf Windows und Linux ein.',
    'Die genaue Serveradresse und der zugehoerige oeffentliche Schluessel sind in den',
    'beiliegenden Installationsskripten hinterlegt.',
    '',
    '1. Windows (Ordner: windows\\)',
    '--------------------------------',
    '- Arbeitsplatz (mit Bestaetigung am Bildschirm, BSI OPS.1.2.5 A2):',
    '  windows\\Install-RustDesk.cmd per Doppelklick starten.',
    '- Server (unbeaufsichtigter Zugriff mit dauerhaftem Passwort):',
    '  windows\\Install-RustDesk-Server.cmd per Doppelklick starten.',
    '- Die Windows-Abfrage zu Administratorrechten bestaetigen.',
    '- Angezeigte RustDesk-ID und Passwort im Passwortmanager sichern und',
    '  anschliessend die erzeugte Datei new-device.txt loeschen.',
    '',
    '2. Linux (Ordner: linux/)',
    '-------------------------',
    'Unterstuetzt werden Debian/Ubuntu, Fedora/RHEL, openSUSE und Arch Linux.',
    '- Arbeitsplatz (Zustimmung am Geraet):',
    '  bash linux/Install-RustDesk-Workstation-Linux.sh',
    '- Server (unbeaufsichtigter Zugriff):',
    '  bash linux/Install-RustDesk-Server-Linux.sh',
    '- Hinweis zu Wayland: Auf Debian/Ubuntu (x86_64) kann bei Bedarf',
    '  --wayland-unattended verwendet werden; alternativ X11-Sitzung nutzen.',
    '- Angezeigte RustDesk-ID und Passwort im Passwortmanager sichern und',
    '  anschliessend die erzeugte Datei new-device.txt loeschen.',
    '',
    '3. Wichtige Hinweise',
    '--------------------',
    '- Installation nur mit ausdruecklicher Zustimmung des Geraeteeigentuemers.',
    '- Das Paket haertet den Client automatisch (keine LAN-Suche, kein direkter',
    '  IP-Zugriff, keine Aenderung der Einstellungen aus einer Sitzung heraus,',
    '  automatischer Abbau bei Untaetigkeit).',
    '- Steht in new-device.txt eine Zeile "Api-Server", ist die Verwaltungskonsole',
    '  unter einer eigenen Adresse erreichbar; das Geraet meldet sich dort.',
    '',
    '4. Herkunft & Lizenz (AGPL-3.0)',
    '-------------------------------',
    `- Dieses Paket enthaelt den unveraenderten offiziellen RustDesk-Installer ${RUSTDESK_VERSION}.`,
    '- Lizenztext: siehe RustDesk-LICENCE.txt (GNU Affero General Public License v3).',
    '- Quelltext zu exakt dieser Version (rustdesk/rustdesk@1.5.3):',
    `  https://github.com/rustdesk/rustdesk/tree/${RUSTDESK_VERSION}`,
    `  https://github.com/rustdesk/rustdesk/archive/refs/tags/${RUSTDESK_VERSION}.zip`,
    '',
  ].join('\n');
}

export function assertStrictLf(buffer, label) {
  if (buffer.length === 0) {
    throw new Error(`LF-Check fehlgeschlagen: '${label}' ist leer.`);
  }
  if (buffer.includes(0x0d)) {
    throw new Error(`LF-Check fehlgeschlagen: '${label}' enthaelt CR-Bytes (\\r); erwartet wird strikt LF.`);
  }
  const text = buffer.toString('utf8');
  if (!text.startsWith('#!')) {
    throw new Error(`Shell-Check fehlgeschlagen: '${label}' hat keinen gueltigen Shebang (#!).`);
  }
}

export function assertStrictCrlf(buffer, label) {
  if (buffer.length === 0) {
    throw new Error(`CRLF-Check fehlgeschlagen: '${label}' ist leer.`);
  }
  let crlfCount = 0;
  for (let i = 0; i < buffer.length; i += 1) {
    const byte = buffer[i];
    if (byte === 0x0d) {
      if (buffer[i + 1] !== 0x0a) {
        throw new Error(`CRLF-Check fehlgeschlagen: '${label}' enthaelt loses CR (\\r) ohne LF bei Byte ${i}.`);
      }
      crlfCount += 1;
      i += 1;
    } else if (byte === 0x0a) {
      throw new Error(`CRLF-Check fehlgeschlagen: '${label}' enthaelt loses LF (\\n) ohne CR bei Byte ${i}.`);
    }
  }
  if (crlfCount === 0) {
    throw new Error(`CRLF-Check fehlgeschlagen: '${label}' enthaelt keine CRLF-Zeilenumbrueche.`);
  }
}

export function validateZipManifest(entries) {
  const seenLower = new Set();
  for (const entry of entries) {
    const zp = entry.zipPath;
    if (!zp || zp.startsWith('/') || zp.includes('\\') || zp.split('/').includes('..')) {
      throw new Error(`Ungueltiger ZIP-Zielpfad: '${zp}'`);
    }
    if (/[<>:"|?*]/.test(zp)) {
      throw new Error(`Ungueltige Windows-Zeichen im ZIP-Zielpfad: '${zp}'`);
    }
    const lower = zp.toLowerCase();
    if (seenLower.has(lower)) {
      throw new Error(`NTFS-Case-Konflikt im ZIP-Manifest: '${zp}'`);
    }
    seenLower.add(lower);

    for (const pattern of FORBIDDEN_ZIP_PATTERNS) {
      if (pattern.test(zp)) {
        throw new Error(`Verbotene Datei im Kunden-ZIP erkannt: '${zp}'`);
      }
    }
  }
}

export function buildDeterministicZip(entries) {
  validateZipManifest(entries);

  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.zipPath, 'utf8');
    const raw = entry.data;
    const crc = crc32(raw);

    let method = 0;
    let payload = raw;
    if (raw.length > 0) {
      const deflated = zlib.deflateRawSync(raw, { level: 9 });
      if (deflated.length < raw.length) {
        method = 8;
        payload = deflated;
      }
    }

    const posixMode = entry.posixMode ?? 0o100644;
    const externalAttrs = ((posixMode & 0xffff) << 16) >>> 0;

    // Local File Header (30 bytes + filename)
    const lfh = Buffer.alloc(30);
    lfh.writeUInt32LE(0x04034b50, 0);
    lfh.writeUInt16LE(20, 4); // version needed: 2.0
    lfh.writeUInt16LE(0x0800, 6); // UTF-8 filename flag
    lfh.writeUInt16LE(method, 8);
    lfh.writeUInt16LE(FIXED_DOS_TIME, 10);
    lfh.writeUInt16LE(FIXED_DOS_DATE, 12);
    lfh.writeUInt32LE(crc, 14);
    lfh.writeUInt32LE(payload.length >>> 0, 18);
    lfh.writeUInt32LE(raw.length >>> 0, 22);
    lfh.writeUInt16LE(nameBuf.length, 26);
    lfh.writeUInt16LE(0, 28);

    localParts.push(lfh, nameBuf, payload);

    // Central Directory File Header (46 bytes + filename)
    const cdfh = Buffer.alloc(46);
    cdfh.writeUInt32LE(0x02014b50, 0);
    cdfh.writeUInt16LE(0x0314, 4); // version made by: UNIX (3), ZIP 2.0 (20)
    cdfh.writeUInt16LE(20, 6); // version needed: 2.0
    cdfh.writeUInt16LE(0x0800, 8); // UTF-8 filename flag
    cdfh.writeUInt16LE(method, 10);
    cdfh.writeUInt16LE(FIXED_DOS_TIME, 12);
    cdfh.writeUInt16LE(FIXED_DOS_DATE, 14);
    cdfh.writeUInt32LE(crc, 16);
    cdfh.writeUInt32LE(payload.length >>> 0, 20);
    cdfh.writeUInt32LE(raw.length >>> 0, 24);
    cdfh.writeUInt16LE(nameBuf.length, 28);
    cdfh.writeUInt16LE(0, 30); // extra length
    cdfh.writeUInt16LE(0, 32); // comment length
    cdfh.writeUInt16LE(0, 34); // disk number start
    cdfh.writeUInt16LE(0, 36); // internal attrs
    cdfh.writeUInt32LE(externalAttrs, 38); // external attrs (POSIX mode in upper 16 bits)
    cdfh.writeUInt32LE(offset >>> 0, 42);

    centralParts.push(cdfh, nameBuf);

    offset += lfh.length + nameBuf.length + payload.length;
  }

  const centralBuffer = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBuffer.length >>> 0, 12);
  eocd.writeUInt32LE(offset >>> 0, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralBuffer, eocd]);
}

function usage() {
  return [
    'Verwendung: node deploy/customer-package/build-combined-package.mjs [OPTIONEN]',
    '',
    `Erzeugt das kombinierte Windows+Linux RustDesk ${RUSTDESK_VERSION} Kundenpaket (${OUTPUT_ZIP_NAME}).`,
    '',
    'Optionen:',
    '  --out-dir <pfad>              Ausgabeverzeichnis (Standard: <repo-root>/dist)',
    `  --win-binary <pfad>           Pfad zur Windows-EXE (Standard: deploy/customer-package/bin/${WIN_BINARY_NAME})`,
    '  --expected-win-sha256 <hex>   Erwarteten Windows-EXE SHA-256 fuer Offline-Tests ueberschreiben',
    '  --allow-download              Fehlende Windows-EXE von GitHub Release 1.5.3 herunterladen (mit SHA-256-Pruefung)',
    '  --package-dir <pfad>          Quellverzeichnis der Skripte (Standard: deploy/customer-package)',
    '  --server <adresse>            RustDesk-Serveradresse, die in die Skripte geschrieben wird',
    '  --key <schluessel>            Oeffentlicher Schluessel des Servers (44 Zeichen Base64)',
    '  --api-server <url>            Optionalen API-Server setzen (vollstaendige https-Adresse)',
    '  --relay-server <adresse>      Optionalen Relay-Server setzen (Host oder IP, optional mit Port)',
    '  --dry-run                     Alle Qualitaets-Gates pruefen und Manifest ausgeben, ohne ZIP zu schreiben',
    '  -h, --help                    Diese Hilfe anzeigen',
    '',
    'Serveradresse und Schluessel kommen aus --server/--key oder aus den Umgebungsvariablen',
    'RUSTDESK_SERVER und RUSTDESK_KEY. Beide Werte sind Pflicht: ohne sie installiert das',
    'Paket einen Client, der keinen Server erreicht.',
    '',
    'Die optionalen Adressen kommen aus --api-server/--relay-server oder aus',
    'RUSTDESK_API_SERVER und RUSTDESK_RELAY_SERVER. Bleiben sie leer, leitet der Client',
    'beide vom Rendezvous-Host ab (Single-Host-Betrieb).',
  ].join('\n');
}

export function parseCliArgs(argv) {
  const opts = {
    outDir: path.join(REPO_ROOT, 'dist'),
    packageDir: __dirname,
    winBinary: null,
    winBinaryExplicit: false,
    expectedWinSha256: OFFICIAL_WIN_SHA256,
    allowDownload: false,
    // The server values come from the command line or from the environment. They are written
    // into the scripts; they are never part of the source.
    server: (process.env.RUSTDESK_SERVER || '').trim(),
    key: (process.env.RUSTDESK_KEY || '').trim(),
    apiServer: (process.env.RUSTDESK_API_SERVER || '').trim(),
    relayServer: (process.env.RUSTDESK_RELAY_SERVER || '').trim(),
    dryRun: false,
    help: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const nextValue = () => {
      if (i + 1 >= argv.length) {
        throw new Error(`Option '${arg}' benoetigt einen Wert.`);
      }
      i += 1;
      return argv[i];
    };

    switch (arg) {
      case '--out-dir':
        opts.outDir = path.resolve(nextValue());
        break;
      case '--package-dir':
        opts.packageDir = path.resolve(nextValue());
        break;
      case '--win-binary':
        opts.winBinary = path.resolve(nextValue());
        opts.winBinaryExplicit = true;
        break;
      case '--expected-win-sha256':
        opts.expectedWinSha256 = nextValue().trim().toLowerCase();
        if (!/^[0-9a-f]{64}$/.test(opts.expectedWinSha256)) {
          throw new Error(`Ungueltiger SHA-256-Hash fuer --expected-win-sha256: '${opts.expectedWinSha256}'`);
        }
        break;
      case '--allow-download':
        opts.allowDownload = true;
        break;
      case '--server':
        opts.server = nextValue().trim();
        break;
      case '--key':
        opts.key = nextValue().trim();
        break;
      case '--api-server':
        opts.apiServer = nextValue().trim();
        break;
      case '--relay-server':
        opts.relayServer = nextValue().trim();
        break;
      case '--dry-run':
        opts.dryRun = true;
        break;
      case '-h':
      case '--help':
        opts.help = true;
        break;
      default:
        throw new Error(`Unbekanntes Argument: '${arg}'. Siehe --help.`);
    }
  }

  if (!opts.winBinary) {
    opts.winBinary = path.join(opts.packageDir, 'bin', WIN_BINARY_NAME);
  }
  return opts;
}

async function downloadWinBinary(destPath, expectedSha256) {
  const res = await fetch(WIN_DOWNLOAD_URL, { redirect: 'follow' });
  if (!res.ok) {
    throw new Error(`Download von ${WIN_DOWNLOAD_URL} fehlgeschlagen: HTTP ${res.status}`);
  }
  const buf = Buffer.from(await res.arrayBuffer());
  const actualSha = sha256Hex(buf);
  if (actualSha !== expectedSha256) {
    throw new Error(
      `SHA-256-Abweichung nach Download von ${WIN_BINARY_NAME}: erwartet ${expectedSha256}, gefunden ${actualSha}.`,
    );
  }
  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  fs.writeFileSync(destPath, buf);
  return buf;
}

function readRequiredFile(filePath) {
  if (!fs.existsSync(filePath)) {
    throw new Error(`Benoetigte Quelldatei fehlt: ${filePath}`);
  }
  return fs.readFileSync(filePath);
}

export async function runBuild(argv) {
  const opts = parseCliArgs(argv);
  if (opts.help) {
    process.stdout.write(`${usage()}\n`);
    return { exitCode: 0, dryRun: true };
  }

  const pkgDir = opts.packageDir;
  if (!fs.existsSync(pkgDir)) {
    throw new Error(`Quellverzeichnis nicht gefunden: ${pkgDir}`);
  }

  // Gate 1 & 2: Read and strictly validate all source scripts + license before touching binary/output.
  const licenseBuf = readRequiredFile(path.join(pkgDir, 'RustDesk-LICENCE.txt'));
  if (licenseBuf.length === 0) {
    throw new Error('RustDesk-LICENCE.txt darf nicht leer sein.');
  }

  const winSpecs = [
    { src: 'Install-RustDesk.cmd', zipPath: 'windows/Install-RustDesk.cmd' },
    { src: 'Install-RustDesk-Server.cmd', zipPath: 'windows/Install-RustDesk-Server.cmd' },
    { src: 'install-rustdesk.ps1', zipPath: 'windows/install-rustdesk.ps1', carriesServer: true },
    { src: 'password.ps1', zipPath: 'windows/password.ps1' },
  ];
  const winEntries = winSpecs.map((spec) => {
    const data = readRequiredFile(path.join(pkgDir, spec.src));
    assertStrictCrlf(data, spec.src);
    return { zipPath: spec.zipPath, data, posixMode: 0o100644 };
  });

  const linuxSpecs = [
    { src: 'install-rustdesk-linux.sh', zipPath: 'linux/install-rustdesk-linux.sh', carriesServer: true },
    { src: 'Install-RustDesk-Workstation-Linux.sh', zipPath: 'linux/Install-RustDesk-Workstation-Linux.sh' },
    { src: 'Install-RustDesk-Server-Linux.sh', zipPath: 'linux/Install-RustDesk-Server-Linux.sh' },
  ];
  const linuxEntries = linuxSpecs.map((spec) => {
    const data = readRequiredFile(path.join(pkgDir, spec.src));
    assertStrictLf(data, spec.src);
    return { zipPath: spec.zipPath, data, posixMode: 0o100755 };
  });

  // The server address and its public key are written into the marked scripts now. Both
  // values are mandatory: without them the package would install a client that reaches no
  // server, and a script with a placeholder left in it points nowhere.
  const missing = [];
  if (!opts.server) missing.push('--server bzw. RUSTDESK_SERVER');
  if (!opts.key) missing.push('--key bzw. RUSTDESK_KEY');
  if (missing.length > 0) {
    throw new Error(
      `Serveradresse oder oeffentlicher Schluessel fehlen: ${missing.join(', ')}. `
      + 'Das Paket traegt beide Werte, damit der Kunde sie nicht selbst eintragen muss.',
    );
  }
  // The installers accept only a host name or an IP address with an optional port, and a key
  // of 44 characters Base64: the client reads the address as a comma separated list of
  // key=value pairs. A value the installers refuse would make a package that installs
  // nothing, so the builder packs only what they accept.
  if (!/^[A-Za-z0-9.-]+(:[0-9]{1,5})?$/.test(opts.server) && !/^\[[0-9A-Fa-f:.]+\](:[0-9]{1,5})?$/.test(opts.server)) {
    throw new Error(`Ungueltige Serveradresse fuer --server bzw. RUSTDESK_SERVER: '${opts.server}'. Erlaubt sind Hostname oder IP-Adresse, optional mit Port.`);
  }
  if (!/^[A-Za-z0-9+/]{43}=$/.test(opts.key)) {
    throw new Error('Ungueltiger oeffentlicher Schluessel fuer --key bzw. RUSTDESK_KEY: erwartet werden 44 Zeichen Base64 (43 Zeichen plus "=").');
  }
  // The client uses the api-server value unchanged as the base of its heartbeat and sysinfo
  // URLs: only a full https address reaches the console. The relay accepts a host or IP with
  // an optional port. An empty api address is legal, but it is loud, so the builder warns.
  if (opts.apiServer && !/^https:\/\/[A-Za-z0-9.-]+(:[0-9]{1,5})?$/.test(opts.apiServer) && !/^https:\/\/\[[0-9A-Fa-f:.]+\](:[0-9]{1,5})?$/.test(opts.apiServer)) {
    throw new Error(`Ungueltige Api-Server-Adresse fuer --api-server bzw. RUSTDESK_API_SERVER: '${opts.apiServer}'. Erlaubt ist nur eine vollstaendige https-Adresse (https://host[:port]).`);
  }
  if (opts.relayServer && !/^[A-Za-z0-9.-]+(:[0-9]{1,5})?$/.test(opts.relayServer) && !/^\[[0-9A-Fa-f:.]+\](:[0-9]{1,5})?$/.test(opts.relayServer)) {
    throw new Error(`Ungueltige Relay-Server-Adresse fuer --relay-server bzw. RUSTDESK_RELAY_SERVER: '${opts.relayServer}'. Erlaubt sind Hostname oder IP-Adresse, optional mit Port.`);
  }
  if (!opts.apiServer) {
    process.stderr.write('WARNUNG: Keine Api-Server-Adresse gesetzt (--api-server bzw. RUSTDESK_API_SERVER). Der Client leitet die Konsolen-Adresse dann vom Rendezvous-Host ab; Geraete erscheinen in der Wartungszentrale nur, wenn deren API genau dort laeuft.\n');
  }
  for (const spec of [...winSpecs, ...linuxSpecs]) {
    if (!spec.carriesServer) continue;
    const entry = [...winEntries, ...linuxEntries].find((e) => e.zipPath === spec.zipPath);
    const original = entry.data.toString('utf8');
    for (const [marker, label] of [
      [SERVER_PLACEHOLDER, 'Serveradresse'],
      [KEY_PLACEHOLDER, 'Schluessel'],
      [API_PLACEHOLDER, 'Api-Server-Adresse'],
      [RELAY_PLACEHOLDER, 'Relay-Server-Adresse'],
    ]) {
      if (!original.includes(marker)) {
        throw new Error(
          `${spec.src} enthaelt den Platzhalter nicht: ${label} koennte `
          + 'nicht geschrieben werden.',
        );
      }
    }
    const replaced = substituteServerValues(original, {
      server: opts.server,
      key: opts.key,
      apiServer: opts.apiServer,
      relayServer: opts.relayServer,
    });
    const left = findPlaceholders(replaced);
    if (left.length > 0) {
      throw new Error(`Platzhalter unaufgeloest in ${spec.src}: ${left.join(', ')}`);
    }
    entry.data = Buffer.from(replaced, 'utf8');
  }

  // Gate 5: Resolve & verify Windows .exe SHA-256.
  let winExeBuf = null;
  let winExeSha256 = opts.expectedWinSha256;
  let winExeStatus = 'verified';

  if (fs.existsSync(opts.winBinary)) {
    winExeBuf = fs.readFileSync(opts.winBinary);
    const actualSha = sha256Hex(winExeBuf);
    if (actualSha !== opts.expectedWinSha256) {
      throw new Error(
        `Pruefsumme von ${path.basename(opts.winBinary)} stimmt nicht (erwartet ${opts.expectedWinSha256}, gefunden ${actualSha}). Nichts wurde gepackt.`,
      );
    }
    winExeSha256 = actualSha;
  } else if (opts.dryRun && !opts.winBinaryExplicit && !opts.allowDownload) {
    winExeBuf = Buffer.alloc(0);
    winExeStatus = 'missing-local-dry-run';
  } else if (opts.allowDownload && !opts.dryRun) {
    winExeBuf = await downloadWinBinary(opts.winBinary, opts.expectedWinSha256);
  } else if (opts.allowDownload && opts.dryRun) {
    winExeBuf = Buffer.alloc(0);
    winExeStatus = 'pending-download-dry-run';
  } else {
    throw new Error(
      `Windows-Binary nicht gefunden: ${opts.winBinary}. Lege die Datei bereit, gib --win-binary an oder nutze --allow-download.`,
    );
  }

  const liesmichBuf = Buffer.from(generateLiesmichText(), 'utf8');

  const entries = [
    { zipPath: 'LIESMICH.txt', data: liesmichBuf, posixMode: 0o100644 },
    { zipPath: 'RustDesk-LICENCE.txt', data: licenseBuf, posixMode: 0o100644 },
    ...winEntries,
    { zipPath: `windows/bin/${WIN_BINARY_NAME}`, data: winExeBuf, posixMode: 0o100644 },
    ...linuxEntries,
  ];

  // Gate 3 & 4: NTFS case-conflict & forbidden-file checks on full manifest.
  validateZipManifest(entries);

  const zipOutPath = path.join(opts.outDir, OUTPUT_ZIP_NAME);
  const shaOutPath = path.join(opts.outDir, OUTPUT_SHA256_NAME);

  if (opts.dryRun) {
    process.stdout.write(`[Trockenlauf] Paket-Ziel: ${zipOutPath}\n`);
    process.stdout.write(`[Trockenlauf] Pruefsummen-Ziel: ${shaOutPath}\n`);
    process.stdout.write(`[Trockenlauf] Windows-Binary: ${opts.winBinary} (Status: ${winExeStatus}, SHA-256: ${winExeSha256})\n`);
    process.stdout.write('[Trockenlauf] Serveradresse und oeffentlicher Schluessel: gesetzt\n');
    process.stdout.write(`[Trockenlauf] Api-Server: ${opts.apiServer || '(nicht gesetzt - Client leitet vom Rendezvous-Host ab)'}\n`);
    process.stdout.write(`[Trockenlauf] Relay-Server: ${opts.relayServer || '(nicht gesetzt - Client leitet vom Rendezvous-Host ab)'}\n`);
    process.stdout.write(`[Trockenlauf] Qualitaets-Gates: LF(.sh)=OK, CRLF(.cmd/.ps1)=OK, NTFS-Case=OK, Clean-Manifest=OK\n`);
    process.stdout.write(`[Trockenlauf] Geplante ZIP-Eintraege (${entries.length}):\n`);
    for (const entry of entries) {
      const modeStr = (entry.posixMode ?? 0o100644).toString(8).padStart(6, '0');
      process.stdout.write(`  - ${entry.zipPath} (mode=${modeStr}, bytes=${entry.data.length})\n`);
    }
    process.stdout.write('[Trockenlauf] Kein ZIP geschrieben.\n');
    return { exitCode: 0, dryRun: true, entries: entries.map((e) => e.zipPath) };
  }

  const zipBuffer = buildDeterministicZip(entries);
  const zipSha256 = sha256Hex(zipBuffer);

  fs.mkdirSync(opts.outDir, { recursive: true });
  fs.writeFileSync(zipOutPath, zipBuffer);
  fs.writeFileSync(shaOutPath, `${zipSha256}  ${OUTPUT_ZIP_NAME}\n`, 'utf8');

  process.stdout.write(`Erzeugt: ${zipOutPath} (${zipBuffer.length} Bytes)\n`);
  process.stdout.write(`SHA-256: ${zipSha256} (${shaOutPath})\n`);
  return {
    exitCode: 0,
    dryRun: false,
    zipOutPath,
    shaOutPath,
    zipSha256,
    entries: entries.map((e) => e.zipPath),
  };
}

const isCliEntry = process.argv[1] && path.resolve(process.argv[1]) === __filename;
if (isCliEntry) {
  runBuild(process.argv.slice(2))
    .then((result) => {
      process.exitCode = result.exitCode ?? 0;
    })
    .catch((err) => {
      process.stderr.write(`ABGEBROCHEN: ${err instanceof Error ? err.message : String(err)}\n`);
      process.exitCode = 1;
    });
}
