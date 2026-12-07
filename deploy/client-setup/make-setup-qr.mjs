#!/usr/bin/env node
// Renders the server settings of a RustDesk client as a QR code for the camera
// scanner of the mobile app. The scanner accepts only codes that start with
// "config=" followed by the short form the client's own export produces
// (ServerConfig.encode in flutter/lib/common.dart:2996-3006: the settings as
// JSON, base64url-encoded with padding and then reversed).
// The image is decoded again and run through the steps of the scanner before
// it is written.
// Usage: node make-setup-qr.mjs --host <id server> --key <public key> [--api <url>] [--relay <server>] --out <file.png>
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { PNG } from 'pngjs';
import jsQR from 'jsqr';
import QRCode from 'qrcode';

const FIELDS = ['host', 'relay', 'api', 'key'];
// Required by showServerSettingFromQr in flutter/lib/mobile/pages/scan_page.dart:151.
export const SCAN_PREFIX = 'config=';
// The client decodes with base64url (RFC 4648 section 5) and expects the
// padding. Node's "base64url" encoding drops the padding, so the canonical
// form is checked before decoding.
const CANONICAL_BASE64URL = /^[A-Za-z0-9_-]+={0,2}$/;

// base64url with padding, the same shape the client produces.
function toBase64Url(text) {
  return Buffer.from(text, 'utf8').toString('base64').replace(/\+/g, '-').replace(/\//g, '_');
}

export function encodeServerConfig({ host, key, api = '', relay = '' }) {
  const json = JSON.stringify({ host, relay, api, key });
  return toBase64Url(json).split('').reverse().join('');
}

export function encodeScanPayload(config) {
  return SCAN_PREFIX + encodeServerConfig(config);
}

// Mirrors ServerConfig.decode of the client: JSON as it is, or the reversed
// base64url string. The base64url string is checked strictly: Node's decoder
// accepts the standard alphabet and a missing padding as well, so it would
// swallow a payload that the client refuses.
export function decodeServerConfig(text) {
  try {
    return JSON.parse(text);
  } catch {
    const reversed = text.split('').reverse().join('');
    if (!CANONICAL_BASE64URL.test(reversed) || reversed.length % 4 !== 0) {
      throw new Error('not a canonical base64url payload');
    }
    return JSON.parse(Buffer.from(reversed, 'base64url').toString('utf8'));
  }
}

// Mirrors the steps of the scanner: the prefix, then the short form.
export function readScanPayload(text) {
  if (!text.startsWith(SCAN_PREFIX)) return null;
  try {
    return decodeServerConfig(text.substring(SCAN_PREFIX.length));
  } catch {
    return null;
  }
}

// The client encodes the JSON as UTF-16 code units and reads it back as UTF-8
// (flutter/lib/common.dart:3002 and :2986). That only round-trips for ASCII,
// so values outside it are rejected here instead of producing a code the
// client reads as garbage.
export function isAscii(text) {
  return /^[\x20-\x7e]*$/.test(text);
}

async function main() {
  const { values } = parseArgs({
    options: {
      host: { type: 'string' },
      key: { type: 'string' },
      api: { type: 'string' },
      relay: { type: 'string' },
      out: { type: 'string' },
    },
  });
  if (!values.host || !values.key || !values.out) {
    console.error(
      'usage: node make-setup-qr.mjs --host <id server> --key <public key> [--api <url>] [--relay <server>] --out <file.png>',
    );
    process.exit(2);
  }
  // Whatever is given here is written to the device as it is, so the shape of
  // the values is checked: a RustDesk public key is 32 bytes in base64, and the
  // address of the Wartungszentrale is only ever reached over HTTPS.
  const shaped =
    !/\s/.test(values.host) &&
    /^[A-Za-z0-9+/]{43}=$/.test(values.key) &&
    (!values.api || values.api.startsWith('https://')) &&
    !values.relay?.match(/\s/);
  if (!shaped) {
    console.error('host and relay must not contain spaces, key must be a RustDesk public key (44 characters), api must start with https://');
    process.exit(2);
  }
  const ascii = FIELDS.every((name) => isAscii(values[name] ?? ''));
  if (!ascii) {
    console.error('host, relay, api and key must not contain characters outside ASCII');
    process.exit(2);
  }
  const config = { host: values.host, key: values.key, api: values.api ?? '', relay: values.relay ?? '' };
  const png = await QRCode.toBuffer(encodeScanPayload(config), { type: 'png', width: 640, margin: 4 });
  const image = PNG.sync.read(png);
  const decoded = jsQR(new Uint8ClampedArray(image.data), image.width, image.height);
  const readBack = decoded ? readScanPayload(decoded.data) : null;
  if (!readBack || !FIELDS.every((name) => readBack[name] === config[name])) {
    console.error('the rendered image does not read back as a code the scanner accepts, nothing written');
    process.exit(1);
  }
  mkdirSync(dirname(values.out), { recursive: true });
  writeFileSync(values.out, png);
  // The address and the key must not end up in a shell history or a log file.
  console.log(
    `written ${values.out} (${image.width}x${image.height}): ${config.host.length} characters of address, key ${config.key.length} characters, api ${config.api ? 'set' : '(none)'}`,
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
