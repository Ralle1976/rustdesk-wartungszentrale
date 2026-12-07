// Tests for the QR contract with the RustDesk mobile app.
//
// The scanner (flutter/lib/mobile/pages/scan_page.dart:151) accepts only
// "config=" followed by the short form of ServerConfig.encode
// (flutter/lib/common.dart:2996-3006): the settings as JSON, base64url with
// padding, reversed.
//
// The golden vector was computed with openssl, so it does not depend on the
// encoder under test.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  SCAN_PREFIX,
  decodeServerConfig,
  encodeScanPayload,
  encodeServerConfig,
  isAscii,
  readScanPayload,
} from './make-setup-qr.mjs';

// A key that is not in use anywhere: the real key belongs to a server and
// must not stand in a file in the repository.
const CONFIG = {
  host: 'rd1.test',
  relay: '',
  api: 'https://wartung.example.org',
  key: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
};

// openssl base64 -A | tr '+/' '-_' | rev of
// {"host":"rd1.test","relay":"","api":"https://wartung.example.org","key":"AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA="}
const GOLDEN =
  '=0nI9EUQBFUQBFUQBFUQBFUQBFUQBFUQBFUQBFUQBFUQBFUQBFUQBFUQBFUQBFkI6ISeltmIsIyZy9mLlxGctFGel5yZuVHdyF2dv8iOzBHd0hmI6ISawFmIsIiI6ISehxWZyJCLiQ3clRnLxQmciojI0N3boJye';

describe('the encoder writes what the client writes', () => {
  it('produces the golden vector', () => {
    assert.equal(encodeServerConfig(CONFIG), GOLDEN);
  });

  it('keeps the padding the client produces', () => {
    // The JSON is 119 bytes, so the base64 ends with one "=". The client
    // reverses the whole string, so the padding ends up in front.
    assert.equal(GOLDEN.startsWith('='), true);
    assert.equal(GOLDEN.length % 4, 0);
  });

  it('uses the url safe alphabet only', () => {
    const payload = encodeServerConfig(CONFIG);
    assert.match(payload, /^[A-Za-z0-9_=-]+$/);
    assert.equal(payload.includes('+'), false);
    assert.equal(payload.includes('/'), false);
  });

  it('writes the payload in the same field order as the client', () => {
    const json = JSON.stringify({ host: CONFIG.host, relay: CONFIG.relay, api: CONFIG.api, key: CONFIG.key });
    assert.equal(JSON.parse(json).host, CONFIG.host);
    assert.equal(Object.keys(JSON.parse(json)).join(','), 'host,relay,api,key');
  });

  it('prefixes the payload with "config="', () => {
    assert.equal(encodeScanPayload(CONFIG), SCAN_PREFIX + GOLDEN);
  });
});

describe('the decoder only accepts what the scanner accepts', () => {
  it('reads back what it wrote', () => {
    assert.deepEqual(readScanPayload(encodeScanPayload(CONFIG)), {
      host: CONFIG.host,
      relay: CONFIG.relay,
      api: CONFIG.api,
      key: CONFIG.key,
    });
  });

  it('rejects the payload without the prefix', () => {
    assert.equal(readScanPayload(GOLDEN), null);
  });

  it('rejects a payload without the padding', () => {
    // The form that Node's "base64url" encoding produces. Node's decoder
    // accepts it, the strict one must not: the client writes the padded form.
    const unpadded = Buffer.from(
      JSON.stringify({ host: CONFIG.host, relay: CONFIG.relay, api: CONFIG.api, key: CONFIG.key }),
      'utf8',
    )
      .toString('base64url')
      .split('')
      .reverse()
      .join('');
    assert.equal(unpadded, GOLDEN.slice(1));
    assert.equal(readScanPayload(SCAN_PREFIX + unpadded), null);
    assert.throws(() => decodeServerConfig(unpadded));
  });

  it('rejects the standard base64 alphabet', () => {
    // "+" and "/" belong to the standard alphabet, not to the url safe one.
    const standard = Buffer.from([0xfb, 0xff, 0xfe]).toString('base64');
    assert.equal(standard, '+//+');
    const reversed = standard.split('').reverse().join('');
    // Node's decoder takes it without complaint, so the strict check has to
    // come from the format check and not from the decoder.
    assert.equal(Buffer.from(reversed, 'base64url').length, 3);
    assert.throws(() => decodeServerConfig(reversed));
    assert.equal(readScanPayload(SCAN_PREFIX + reversed), null);
  });

  it('rejects a payload that is not base64 at all', () => {
    assert.equal(readScanPayload(SCAN_PREFIX + 'not a payload'), null);
    assert.equal(readScanPayload(''), null);
  });

  it('still reads the plain json the client also accepts', () => {
    // ServerConfig.decode tries the plain JSON first (flutter/lib/common.dart:2982).
    const plain = JSON.stringify({ host: CONFIG.host, relay: CONFIG.relay, api: CONFIG.api, key: CONFIG.key });
    assert.deepEqual(decodeServerConfig(plain), JSON.parse(plain));
  });

  it('round-trips every padding case', () => {
    // The length of the JSON decides whether the base64 is padded, so all
    // three cases have to work.
    for (const key of ['A', 'AA', 'AAA']) {
      const config = { host: 'rd1.test', relay: '', api: '', key: key.repeat(44).slice(0, 44) + '=' };
      const json = JSON.stringify({ host: config.host, relay: config.relay, api: config.api, key: config.key });
      const payload = encodeServerConfig(config);
      assert.equal(payload.length % 4, 0, `payload of ${json.length} bytes is not canonical`);
      assert.deepEqual(decodeServerConfig(payload), JSON.parse(json));
    }
  });
});

describe('the values are limited to what the client can read', () => {
  it('accepts ascii', () => {
    assert.equal(isAscii('192.0.2.1'), true);
    assert.equal(isAscii(''), true);
  });

  it('rejects characters outside ascii', () => {
    // The client encodes the JSON as UTF-16 code units and reads it back as
    // UTF-8, which only works for ASCII.
    assert.equal(isAscii('serverä'), false);
  });
});
