import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { Client, Pool } from 'pg';
import { append, resetLedger, rolledOut, type Anchors } from '../../../tests/db/helpers';
import { startTestDb, type TestDb } from '../../../tests/db/testdb';
import { Refused } from '../auth/route';
import { queryAuditLedger } from './service';

let db!: TestDb;
let owner!: Client;
let pool!: Pool;
let anchors!: Anchors;

beforeAll(async () => {
  db = await startTestDb();
  owner = new Client({ connectionString: db.ownerUrl });
  pool = new Pool({ connectionString: db.appUrl });
  await owner.connect();
  anchors = await rolledOut(pool);
});

afterAll(async () => {
  await pool?.end();
  await owner?.end();
  await db?.stop();
});

beforeEach(async () => {
  await resetLedger(owner);
  // The anchor of the last test secures a head that no longer exists; the empty chain gets its own.
  anchors = await rolledOut(pool);
});

// Three entries, each about another device. The first is a report of a device, which names its ID in its own part;
// the second is a change by a person, which names the device in the part the server wrote.
async function threeEntries(): Promise<void> {
  await append(pool, { kind: 'SESSION', payload: { type: 'connection', event: 'e-1', reported: { id: '410200301', action: '1' } } }, anchors);
  await append(pool, { kind: 'ADMIN', payload: { type: 'device_assign', device: { id: 'c7b0d9e0-5b8f-4a7e-9a3a-1f0bd6e2f1a1', rustdesk_id: '410200302' }, by: 'Anna Beispiel' } }, anchors);
  await append(pool, { kind: 'SESSION', payload: { type: 'file', event: 'e-3', reported: { id: '410200303', anzahl_dateien: '2' } } }, anchors);
  // erstellt_am is set by the clock of the database and is part of no hash (features/devices/endpoints.ts). The
  // test sets it as that clock would have: 23:30 on the 3rd and half an hour after midnight on the 4th, in the zone
  // of the pages, and the 5th.
  await owner.query('ALTER TABLE public.ledger_entry DISABLE TRIGGER ledger_entry_immutable');
  await owner.query(
    `UPDATE public.ledger_entry SET erstellt_am = CASE nutzlast->'reported'->>'id'
       WHEN '410200301' THEN '2026-12-03T22:30:00Z'::timestamptz
       WHEN '410200303' THEN '2026-12-05T10:00:00Z'::timestamptz
       ELSE '2026-12-03T23:30:00Z'::timestamptz END`,
  );
  await owner.query('ALTER TABLE public.ledger_entry ENABLE TRIGGER ledger_entry_immutable');
}

// The devices of the entries of a result, newest first.
async function devicesOf(filter: Parameters<typeof queryAuditLedger>[1]): Promise<(string | null)[]> {
  return (await queryAuditLedger(pool, filter)).entries.map((entry) => entry.deviceRef);
}

it('finds a report of a device by the ID the device named, and names that device in the summary', async () => {
  await threeEntries();
  expect(await devicesOf({ device: '410200301' })).toEqual(['410200301']);
  expect(await devicesOf({ device: '41020030' })).toEqual(['410200303', '410200302', '410200301']);
  expect(await queryAuditLedger(pool, { device: '410200999' })).toMatchObject({ totalMatched: 0, entries: [] });
});

it('counts a day to its last second in the zone of the pages', async () => {
  await threeEntries();
  // 23:30 on the 3rd in the zone is in that day; half an hour after midnight on the 4th is in the next one.
  expect(await devicesOf({ from: '2026-12-03', to: '2026-12-03' })).toEqual(['410200301']);
  expect(await devicesOf({ to: '2026-12-03' })).toEqual(['410200301']);
  expect(await devicesOf({ to: '2026-12-04' })).toEqual(['410200302', '410200301']);
  expect(await devicesOf({ from: '2026-12-04' })).toEqual(['410200303', '410200302']);
  expect(await devicesOf({ from: '2026-12-03T23:00' })).toEqual(['410200303', '410200302', '410200301']);
});

it('refuses a bound that is no date instead of leaving it out', async () => {
  await threeEntries();
  await expect(queryAuditLedger(pool, { from: 'letzten Montag' })).rejects.toBeInstanceOf(Refused);
});
