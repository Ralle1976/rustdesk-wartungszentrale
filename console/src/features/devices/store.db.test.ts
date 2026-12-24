import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Client } from 'pg';
import { startTestDb, type TestDb } from '../../../tests/db/testdb';
import type { AnchorSource } from '../ledger/ledger';
import { ensureDevice, listDevices, saveInventory, type DeviceContext, type Seen } from './store';

let db!: TestDb;
let owner!: Client;
let context!: DeviceContext;
let admitted: string[];

// This file appends nothing to the chain: a call of the source would be a mistake.
const neverAnchors: AnchorSource = { newest: async () => { throw new Error('this test appends nothing'); } };

beforeAll(async () => {
  db = await startTestDb();
  owner = new Client({ connectionString: db.ownerUrl });
  await owner.connect();
  process.env.APP_DATABASE_URL = db.appUrl;
  const [{ pool }, { prisma }] = await Promise.all([import('../../lib/db'), import('../../lib/prisma')]);
  context = {
    zone: 'kunden', addressTag: TAG, tagOf: () => '0000000000000000', pool, prisma, anchors: neverAnchors,
    admitRegistration: async () => {}, admitAppend: async () => {},
  };
});

afterAll(async () => {
  await context?.prisma.$disconnect();
  await context?.pool.end();
  await owner?.end();
  await db?.stop();
});

beforeEach(async () => {
  // The groups of a tenant point at it, so they go in the same statement.
  await owner.query('TRUNCATE public.device, public.device_group, public.tenant');
  admitted = [];
  context.admitRegistration = async () => {
    admitted.push('admitted');
  };
});

const TAG = '0123456789abcdef';
const PAIR = { id: '123456789', uuid: 'MDAwMDAwMDAtMDAwMC00MDAwLTgwMDAtMDAwMDAwMDAwMDAx' };
// The same RustDesk ID with another UUID: another device.
const OTHER = { id: PAIR.id, uuid: 'MTAwMDAwMDAtMDAwMC00MDAwLTgwMDAtMDAwMDAwMDAwMDAx' };
const THIRD = { id: PAIR.id, uuid: 'MjAwMDAwMDAtMDAwMC00MDAwLTgwMDAtMDAwMDAwMDAwMDAx' };
const ensure = (contextOf: DeviceContext, report = PAIR, seen?: Seen) => ensureDevice(contextOf, report, seen);

describe('ensureDevice', () => {
  it('ensureDevice_registersAnUnknownPairAsPending', async () => {
    const device = await ensure(context, PAIR, { lastSeenAt: new Date('2026-11-25T12:00:00.000Z'), clientVersion: '1005030' });
    // No alarm on the message that creates the row: there was no address before it.
    expect(device).toMatchObject({
      rustdesk_id: PAIR.id, device_uuid: PAIR.uuid, zone: 'kunden', state: 'pending', tenant_id: null,
      address_tag_last: TAG, addressChanged: false,
    });
    expect(admitted).toEqual(['admitted']);
    const [row] = await listDevices(context.prisma);
    expect(row).toMatchObject({
      id: device.id, zone: 'kunden', state: 'pending', client_version: '1005030', hostname: null, tenant: null, address_tag_last: TAG,
    });
    expect(row.last_seen_at).toEqual(new Date('2026-11-25T12:00:00.000Z'));
    expect(row.first_seen_at).toBeInstanceOf(Date);
  });

  it('ensureDevice_keepsAKnownIdWithAnotherUuidApart', async () => {
    const known = await ensure(context);
    const other = await ensure(context, OTHER, { clientVersion: '1005030' });
    // An empty version is a missing one, on a new row as well.
    const third = await ensure(context, THIRD, { clientVersion: '' });
    expect(other.id).not.toBe(known.id);
    expect(other.state).toBe('pending');
    const rows = await listDevices(context.prisma);
    expect(rows.map((row) => [row.id, row.client_version])).toEqual([[known.id, null], [other.id, '1005030'], [third.id, null]]);
    expect(admitted).toEqual(['admitted', 'admitted', 'admitted']);
  });

  it('ensureDevice_keepsTheZonesApart', async () => {
    const kunden = await ensure(context);
    const intern = await ensure({ ...context, zone: 'intern' });
    expect(intern.id).not.toBe(kunden.id);
    expect((await listDevices(context.prisma)).map((row) => [row.rustdesk_id, row.zone])).toEqual([
      ['123456789', 'intern'], ['123456789', 'kunden'],
    ]);
  });

  it('ensureDevice_touchesOnlySeenAndVersionOfAKnownDevice', async () => {
    const tenant = await context.prisma.tenant.create({ data: { kind: 'customer', name: 'A', contract_status: 'active' } });
    const device = await ensure(context, PAIR, { clientVersion: '1005030' });
    await context.prisma.device.update({ where: { id: device.id }, data: { tenant_id: tenant.id, state: 'active', hostname: 'PC' } });
    // A heartbeat without ver leaves the version of the row.
    const again = await ensure(context, PAIR, { lastSeenAt: new Date('2026-11-25T12:05:00.000Z') });
    expect(again).toMatchObject({ id: device.id, state: 'active', tenant_id: tenant.id, addressChanged: false });
    expect(await listDevices(context.prisma)).toEqual([expect.objectContaining({
      id: device.id, hostname: 'PC', client_version: '1005030', state: 'active', tenant_id: tenant.id,
      address_tag_last: TAG, last_seen_at: new Date('2026-11-25T12:05:00.000Z'),
    })]);
    // An empty ver is a missing one as well.
    await ensure(context, PAIR, { lastSeenAt: new Date('2026-11-25T12:05:15.000Z'), clientVersion: '' });
    expect(await listDevices(context.prisma)).toMatchObject([{ client_version: '1005030', last_seen_at: new Date('2026-11-25T12:05:15.000Z') }]);
    // A sent ver replaces the version.
    await ensure(context, PAIR, { lastSeenAt: new Date('2026-11-25T12:05:30.000Z'), clientVersion: '1005031' });
    expect(await listDevices(context.prisma)).toMatchObject([{ client_version: '1005031', last_seen_at: new Date('2026-11-25T12:05:30.000Z') }]);
    expect(admitted).toEqual(['admitted']);
  });

  it('ensureDevice_remembersTheLastAddressTag', async () => {
    // Nothing was seen before the first message: no comparison, so no change and no alarm.
    expect((await ensure(context)).addressChanged).toBe(false);
    // The comparison starts with the second message. The same address again: nothing changed, and without a
    // heartbeat nothing was written to last_seen_at.
    expect((await ensure(context)).addressChanged).toBe(false);
    const moved = await ensure({ ...context, addressTag: 'fedcba9876543210' });
    expect(moved).toMatchObject({ address_tag_last: 'fedcba9876543210', addressChanged: true });
    expect(await listDevices(context.prisma)).toMatchObject([{ address_tag_last: 'fedcba9876543210', last_seen_at: null }]);
    // A row written by hand has no tag: its first message writes one, without an alarm.
    await context.prisma.device.create({
      data: { rustdesk_id: OTHER.id, device_uuid: OTHER.uuid, zone: 'kunden', state: 'pending', first_seen_at: new Date() },
    });
    expect((await ensure(context, OTHER)).addressChanged).toBe(false);
    expect((await listDevices(context.prisma)).map((row) => [row.device_uuid, row.address_tag_last]))
      .toEqual([[PAIR.uuid, 'fedcba9876543210'], [OTHER.uuid, TAG]]);
  });

  it('ensureDevice_asksForAdmissionOnlyWhenItRegisters', async () => {
    await ensure(context, PAIR, { lastSeenAt: new Date() });
    await ensure(context, PAIR, { lastSeenAt: new Date() });
    expect(admitted).toEqual(['admitted']);
  });

  it('ensureDevice_registersNothingWhenAdmissionIsRefused', async () => {
    context.admitRegistration = async () => {
      throw new Error('budget used up');
    };
    await expect(ensure(context)).rejects.toThrow('budget used up');
    expect(await listDevices(context.prisma)).toEqual([]);
  });

  it('ensureDevice_takesTwoFirstMessagesAtOnce', async () => {
    // The client sends the inventory and the heartbeats of a new device in one go. Made deterministic: the two
    // heartbeats wait at the admission until they have both found no row and the inventory has its row, so both
    // lose the race for certain.
    let heartbeats = 0;
    let bothAreWaiting!: () => void;
    const bothHeartbeatsWaiting = new Promise<void>((resolve) => { bothAreWaiting = resolve; });
    let open!: () => void;
    const gate = new Promise<void>((resolve) => { open = resolve; });
    const admitHeartbeat = async () => {
      admitted.push('admitted');
      if (++heartbeats === 2) bothAreWaiting();
      await gate;
    };
    const admitInventory = async () => {
      admitted.push('admitted');
      await bothHeartbeatsWaiting;
    };
    const seen = { lastSeenAt: new Date('2026-11-25T12:00:00.000Z'), clientVersion: '1005030' };
    const inventory = ensure({ ...context, admitRegistration: admitInventory });
    const one = ensure({ ...context, admitRegistration: admitHeartbeat }, PAIR, seen);
    const two = ensure({ ...context, admitRegistration: admitHeartbeat }, PAIR, seen);
    try {
      await inventory;
    } finally {
      open();
    }
    const results = await Promise.all([inventory, one, two]);
    expect(new Set(results.map((device) => device.id)).size).toBe(1);
    // No alarm from a message that lost the race: it compares with the tag the winner wrote, its own.
    expect(results.map((device) => device.addressChanged)).toEqual([false, false, false]);
    // A lost race cost a point of the budget as well, and what a heartbeat saw is on the row, whoever won.
    expect(admitted).toEqual(['admitted', 'admitted', 'admitted']);
    // One row, whoever won: counted before it is looked at.
    expect(await listDevices(context.prisma)).toHaveLength(1);
    expect(await listDevices(context.prisma)).toMatchObject([{ client_version: '1005030', last_seen_at: seen.lastSeenAt }]);
  });
});

describe('inventory', () => {
  it('saveInventory_keepsWhatWasSentAndClearsTheRest', async () => {
    const device = await ensure(context);
    await saveInventory(context.prisma, device.id, {
      hostname: 'PC-KUNDE-01', os: 'windows / Windows 11 Pro - 11 (26200)',
      cpu: 'Intel(R) Core(TM) i5-8500 CPU @ 3.00GHz', memory: '16GB', username: 'benutzer',
    });
    await saveInventory(context.prisma, device.id, { hostname: 'PC-KUNDE-01', username: '' });
    const [row] = await listDevices(context.prisma);
    expect(row).toMatchObject({ hostname: 'PC-KUNDE-01', os: null, cpu: null, memory: null, username: null, last_seen_at: null, address_tag_last: TAG });
  });
});
