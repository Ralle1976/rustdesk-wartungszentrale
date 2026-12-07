import { afterAll, describe, expect, it, vi } from 'vitest';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { addressTag } from '../../lib/addressTag';
import {
  ANCHOR_TIMEOUT_MS, AnchorMissingError, AnchorSourceTimeoutError, AnchorViolationError, LedgerDamagedError,
} from '../ledger/ledger';
import { connectionSchema, type ConnectionReport } from './messages';
import { AppendFailed, type DeviceEndpoint } from './request';

const HOST = 'wartung-dev-kunden.example.cloud';
const ZONES = `${HOST}=kunden`;
// Every variable of the set is set here, so that every test stands on its own, except the second: it needs the
// failed creation of the first. The address connects nowhere: no test here reaches a database.
process.env.APP_DATABASE_URL = 'postgresql://wartung_app@127.0.0.1:1/wartung';
process.env.DEVICE_ZONES = ZONES;
process.env.ADDRESS_TAG_KEY = 'schluessel-der-anfrageschicht-mit-32-zeichen';
process.env.ANCHOR_FILE = join(tmpdir(), 'wartungszentrale-api-ankers.jsonl');

// A request as it arrives behind Traefik. The host header is set because a Request of this runtime has none on its own.
const request = () => new Request(`https://${HOST}/api/audit/conn`, {
  method: 'POST', headers: { host: HOST, 'content-type': 'application/json' }, body: '{"id":"1","uuid":"u"}',
});
const zones: string[] = [];
const collector: DeviceEndpoint<ConnectionReport> = {
  schema: connectionSchema,
  async handle(_report, context) {
    zones.push(context.zone);
    return new Response(null, { status: 200 });
  },
};

describe('the set of the device interface', () => {
  it('handleDevice_answers503WhileTheSetCannotBeMade', async () => {
    // A value that is no list of host=zone, until the test ends.
    process.env.DEVICE_ZONES = 'kein Gleichheitszeichen';
    const api = await import('./api');
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const response = await api.handleDevice(request(), collector);
      expect([response.status, response.headers.get('retry-after'), await response.json()])
        .toEqual([503, '10', { error: 'service unavailable' }]);
      // The fixed text of the reader names the cause without revealing any secret.
      expect(log).toHaveBeenCalledWith('device interface is not ready: DEVICE_ZONES must list host=zone with zone kunden or intern');
    } finally {
      log.mockRestore();
      process.env.DEVICE_ZONES = ZONES;
    }
  });

  it('handleDevice_makesTheSetAgainOnTheNextRequest', async () => {
    // A kept rejection would answer 503 for as long as the process runs. This test needs the failure of the one before.
    process.env.DEVICE_ZONES = ZONES;
    const api = await import('./api');
    expect((await api.handleDevice(request(), collector)).status).toBe(200);
    expect(zones).toEqual(['kunden']);
  });

  it('handleOrigin_namesZoneAddressAndTag', async () => {
    const api = await import('./api');
    const response = await api.handleOrigin(new Request(`https://${HOST}/api/herkunft`, { headers: { host: HOST, 'x-real-ip': '203.0.113.10' } }));
    expect([response.status, await response.json()]).toEqual([200, {
      zone: 'kunden', address: '203.0.113.10', address_tag: addressTag(process.env.ADDRESS_TAG_KEY ?? '', '203.0.113.10'),
    }]);
  });

  it('handleOrigin_refusesAHostThatStandsForNoZone', async () => {
    // Behind the zone check of the device endpoints, like handleDevice_refusesAHostThatStandsForNoZone.
    const api = await import('./api');
    const response = await api.handleOrigin(new Request('https://other.example.cloud/api/herkunft', { headers: { host: 'other.example.cloud' } }));
    expect([response.status, await response.json()]).toEqual([404, { error: 'unknown zone' }]);
  });
});

describe('ledger alarms', () => {
  it('handleDevice_answers503AndLogsTheAlarmWhenTheLedgerTakesNothing', async () => {
    // The four states of the ledger in which nothing is appended (stage 2A). The client repeats on 503, and for a report
    // with a nonce the event key keeps the repeat from a second entry (task 5). The operator gets the code of the alarm.
    const failures: [Error, string][] = [
      [new AnchorViolationError('behind', 3n, 1n), 'alarm LEDGER_ANCHOR_VIOLATION: comparison behind, anchor 3, head 1'],
      [new AnchorMissingError(3n), 'alarm LEDGER_ANCHOR_MISSING: head 3'],
      [new AnchorSourceTimeoutError(), `alarm LEDGER_ANCHOR_TIMEOUT: limit ${ANCHOR_TIMEOUT_MS} ms`],
      [new LedgerDamagedError(3n, 2), 'alarm LEDGER_DAMAGED: head 3, count 2'],
    ];
    for (const [failure, line] of failures) {
      // What an endpoint throws after a refused append.
      const failing: DeviceEndpoint<ConnectionReport> = {
        schema: connectionSchema,
        async handle() {
          throw new AppendFailed(failure);
        },
      };
      const api = await import('./api');
      const log = vi.spyOn(console, 'error').mockImplementation(() => {});
      try {
        const response = await api.handleDevice(request(), failing);
        expect([response.status, response.headers.get('retry-after'), await response.json()])
          .toEqual([503, '10', { error: 'ledger unavailable' }]);
        expect(log).toHaveBeenCalledWith(line);
      } finally {
        log.mockRestore();
      }
    }
  });
});

afterAll(async () => {
  const [{ pool }, { prisma }] = await Promise.all([import('../../lib/db'), import('../../lib/prisma')]);
  await Promise.all([pool.end(), prisma.$disconnect()]);
});
