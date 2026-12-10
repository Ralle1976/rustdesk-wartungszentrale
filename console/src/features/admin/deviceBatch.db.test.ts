import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, rm, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { Client, type Pool } from 'pg';
import { startTestDb, testPool, type TestDb } from '../../../tests/db/testdb';
import { resetLedger } from '../../../tests/db/helpers';
import { verifyLedger } from '../ledger/ledger';
import { FileAnchors } from '../ledger/anchors';
import { createAnchor } from '../ledger/ledger';
import { assignDeviceBatch, handleChainRefusal, type BatchResult } from './deviceBatch';
import type { SignedIn } from '../auth/sessions';

// The Sammel-Freigabe on the database of the tests (wave 6, §3.1.2/3.1.3): one request, one entry per device,
// one result per naming — and the batch stops as soon as an outcome is unclear.
let db!: TestDb;
let owner!: Client;
let pool!: Pool;
type ConsolePrisma = (typeof import('../../lib/prisma'))['prisma'];
let prisma!: ConsolePrisma;
let anchors!: FileAnchors;
let dir!: string;

beforeAll(async () => {
  db = await startTestDb();
  owner = new Client({ connectionString: db.ownerUrl });
  pool = testPool(db.appUrl);
  await owner.connect();
  process.env.APP_DATABASE_URL = db.appUrl;
  ({ prisma } = await import('../../lib/prisma'));
  dir = await mkdtemp(join(tmpdir(), 'wartungszentrale-device-batch-'));
  anchors = new FileAnchors(join(dir, 'ankers.jsonl'));
  await anchors.append(await createAnchor(pool, anchors));
});

afterAll(async () => {
  await prisma?.$disconnect();
  await Promise.all([owner?.end(), pool?.end()]);
  await db?.stop();
  await rm(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  await resetLedger(owner);
  await owner.query('TRUNCATE device');
  await owner.query("DELETE FROM public.tenant WHERE kind = 'customer'");
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

const me = (role: string): SignedIn =>
  ({ personId: 'p1', name: 'Anna Beispiel', role, sessionId: 's-1', verifiedAt: null });

const ctx = () => ({ prisma, pool, anchors });

type Seeded = { state?: string; zone?: 'kunden' | 'intern' };
// A waiting device of the customer zone, as the heartbeat leaves it, with its own RustDesk id per call.
const seedDevice = async (other: Seeded = {}): Promise<{ id: string; rustdeskId: string }> => {
  const rustdeskId = String(234567890 + (await owner.query('SELECT count(*)::int AS n FROM public.device')).rows[0].n);
  const { rows } = await owner.query<{ id: string }>(
    `INSERT INTO public.device (rustdesk_id, device_uuid, zone, state, tenant_id, hostname, first_seen_at)
     VALUES ($1, $2, $3, $4, NULL, $5, now() - interval '1 day') RETURNING id`,
    [rustdeskId, Buffer.from(`uuid-${rustdeskId}`).toString('base64'), other.zone ?? 'kunden', other.state ?? 'pending', `PC-${rustdeskId}`],
  );
  return { id: rows[0].id, rustdeskId };
};

const seedTenant = async (): Promise<string> =>
  (await owner.query<{ id: string }>(
    `INSERT INTO public.tenant (kind, name, contract_status) VALUES ('customer', 'Müller GmbH', 'active') RETURNING id`,
  )).rows[0].id;

const rows = async (): Promise<{ id: string; state: string; tenant_id: string | null }[]> =>
  (await pool.query('SELECT id, state, tenant_id FROM public.device ORDER BY rustdesk_id')).rows;

const BAD_ID = '11111111-1111-4111-8111-111111111111';

describe('assignDeviceBatch', () => {
  it('contract_aBatchAssignsItsDevicesInRequestOrderAndNamesEveryResult', async () => { // AT-W6-27 a2
    const tenantId = await seedTenant();
    const a = await seedDevice(); // waiting, customer zone
    const b = await seedDevice({ state: 'active' }); // not waiting
    const c = await seedDevice({ zone: 'intern' }); // cross zone
    const missing = '99999999-9999-4999-8999-999999999999';

    const outcome = await assignDeviceBatch(ctx(), me('owner'), {
      tenantId,
      deviceIds: [a.id, b.id, c.id, missing, 'keine-id', null, a.id.toUpperCase()],
    });

    expect(outcome.batchId).toMatch(/^[0-9a-f-]{36}$/);
    // The repeated naming falls away: seven namings, six results, one assignment.
    expect(outcome.summary).toEqual({
      requested: 7, unique: 6, assigned: 1, refused: 5, conflict: 0, ledgerFailed: 0, updateFailed: 0, notAttempted: 0,
    });
    expect(outcome.results.map((r) => r.status)).toEqual([
      'assigned', 'refused', 'refused', 'not_found', 'invalid', 'invalid',
    ]);
    // reason is on every result except the assigned ones, as code + German sentence.
    expect(outcome.results[0].reason).toBeUndefined();
    expect(outcome.results[1].reason?.code).toBe('state');
    expect(outcome.results[1].reason?.message).toContain('nicht wartend');
    expect(outcome.results[2].reason?.code).toBe('zone');
    expect(outcome.results[3].reason?.code).toBe('not_found');
    expect(outcome.results[4].reason?.code).toBe('invalid');
    expect(outcome.results[1].deviceId).toBe(b.id);
    expect(outcome.results[2].deviceId).toBe(c.id);
  });

  it('contract_theBatchCarriesItsIdPositionAndSizeIntoEveryEntry', async () => {
    const tenantId = await seedTenant();
    const a = await seedDevice();
    const b = await seedDevice();

    const outcome = await assignDeviceBatch(ctx(), me('owner'), { tenantId, deviceIds: [a.id, 'x', b.id] });

    const entries = (await pool.query<{ nutzlast: { batch: { id: string; index: number; size: number } } }>(
      `SELECT nutzlast FROM public.ledger_entry WHERE nutzlast->>'type' = 'device_assign' ORDER BY seq`,
    )).rows;
    expect(entries.map((row) => [row.nutzlast.batch.index, row.nutzlast.batch.size])).toEqual([[1, 3], [3, 3]]);
    expect(new Set(entries.map((row) => row.nutzlast.batch.id))).toEqual(new Set([outcome.batchId]));
  });

  it('contract_aRefusalBeforeTheChainWritesNoEntryAndMovesNoRow', async () => { // AT-W6-27 a1
    const tenantId = await seedTenant();
    const busy = await seedDevice({ state: 'disabled' });
    const cross = await seedDevice({ zone: 'intern' });

    const outcome = await assignDeviceBatch(ctx(), me('owner'), { tenantId, deviceIds: [busy.id, cross.id, BAD_ID] });

    expect(outcome.summary).toMatchObject({ unique: 3, assigned: 0, refused: 3, notAttempted: 0 });
    expect((await pool.query('SELECT count(*)::int AS n FROM public.ledger_entry')).rows[0].n).toBe(0);
    expect((await rows()).map((r) => r.state)).toEqual(['disabled', 'pending']);
  });

  it('contract_aConflictNamesItsEntryAndLeavesTheRowUntouched', async () => {
    const tenantId = await seedTenant();
    const a = await seedDevice();
    const b = await seedDevice();
    vi.spyOn(prisma.device, 'updateMany').mockResolvedValue({ count: 0 } as Awaited<ReturnType<typeof prisma.device.updateMany>>);

    const outcome = await assignDeviceBatch(ctx(), me('owner'), { tenantId, deviceIds: [a.id, b.id] });

    expect(outcome.results.map((r) => r.status)).toEqual(['conflict', 'conflict']);
    expect(outcome.results[0].ledgerSeq).toEqual(expect.any(String));
    expect(outcome.results[0].reason?.code).toBe('conflict');
    expect(outcome.results[0].reason?.message).toContain('Eintrag #');
    expect((await rows()).map((r) => r.state)).toEqual(['pending', 'pending']);
    expect((await pool.query('SELECT count(*)::int AS n FROM public.ledger_entry')).rows[0].n).toBe(2);
  });

  it('contract_aLostWriteConfirmationIsReadBackAsAssigned', async () => {
    const tenantId = await seedTenant();
    const a = await seedDevice();
    // The write goes through, the confirmation is lost: the read-back finds the row moved and says assigned.
    vi.spyOn(prisma.device, 'updateMany').mockImplementationOnce((async () => {
      await pool.query(`UPDATE public.device SET state = 'active', tenant_id = $1 WHERE id = $2`, [tenantId, a.id]);
      throw new Error('connection lost');
    }) as never);

    const outcome = await assignDeviceBatch(ctx(), me('owner'), { tenantId, deviceIds: [a.id] });

    expect(outcome.results[0]).toMatchObject({ status: 'assigned', deviceId: a.id });
    expect(outcome.results[0].reason).toBeUndefined();
  });

  it('contract_anUnconfirmedFailedWriteIsUpdateFailedAndTheBatchContinues', async () => {
    const tenantId = await seedTenant();
    const a = await seedDevice();
    const b = await seedDevice();
    vi.spyOn(prisma.device, 'updateMany').mockRejectedValueOnce(new Error('connection lost'));

    const outcome = await assignDeviceBatch(ctx(), me('owner'), { tenantId, deviceIds: [a.id, b.id] });

    expect(outcome.results.map((r) => r.status)).toEqual(['update_failed', 'assigned']);
    expect(outcome.results[0].reason?.code).toBe('UPDATE_FAILED');
    expect(outcome.results[0].ledgerSeq).toEqual(expect.any(String));
    expect((await rows()).map((r) => r.state)).toEqual(['pending', 'active']);
  });

  it('contract_aChainRefusalStopsTheBatchWithNotAttemptedDevices', async () => {
    const tenantId = await seedTenant();
    const a = await seedDevice();
    const b = await seedDevice();
    const c = await seedDevice();
    // The source of the anchors fails: the chain takes no entry, the batch stops after the unclear device.
    const good = await readFile(anchors.path, 'utf8');
    await writeFile(anchors.path, `${good}{broken\n`);

    const outcome = await assignDeviceBatch(ctx(), me('owner'), { tenantId, deviceIds: [a.id, b.id, c.id] });

    expect(outcome.results.map((r) => r.status)).toEqual(['ledger_failed', 'not_attempted', 'not_attempted']);
    expect(outcome.results[0].reason?.code).toBe('LEDGER_UNAVAILABLE');
    expect(outcome.results[1].reason?.code).toBe('LEDGER_UNAVAILABLE');
    expect(outcome.summary).toMatchObject({ unique: 3, assigned: 0, ledgerFailed: 1, notAttempted: 2 });
    expect((await rows()).map((r) => r.state)).toEqual(['pending', 'pending', 'pending']);
    expect((await pool.query('SELECT count(*)::int AS n FROM public.ledger_entry')).rows[0].n).toBe(0);

    await writeFile(anchors.path, good); // the chain answers again; a new batch assigns all three
    const retry = await assignDeviceBatch(ctx(), me('owner'), { tenantId, deviceIds: [a.id, b.id, c.id] });
    expect(retry.summary.assigned).toBe(3);
    expect(await verifyLedger(pool)).toEqual({ ok: true, checked: 3 });
  });

  it('contract_aReadFailureStopsTheRestAsNotAttempted', async () => {
    const tenantId = await seedTenant();
    const a = await seedDevice();
    const b = await seedDevice();
    const c = await seedDevice();
    const real = prisma.device.findUnique.bind(prisma.device);
    const spy = vi.spyOn(prisma.device, 'findUnique');
    spy.mockImplementationOnce(real as never);
    spy.mockRejectedValueOnce(new Error('database down'));

    const outcome = await assignDeviceBatch(ctx(), me('owner'), { tenantId, deviceIds: [a.id, b.id, c.id] });

    expect(outcome.results.map((r) => r.status)).toEqual(['assigned', 'not_attempted', 'not_attempted']);
    expect(outcome.results[1].reason?.code).toBe('database');
    expect(outcome.results[2].reason?.code).toBe('database');
    expect((await rows()).map((r) => r.state)).toEqual(['active', 'pending', 'pending']);
  });

  it('contract_theNachleseSaysUpdateFailedWhenTheEntryStandsInTheChain', async () => {
    const tenantId = await seedTenant();
    const a = await seedDevice();
    // A real entry of this batch stands in the chain and its write confirmation was lost: the Nachlese finds
    // the entry of this batch and this position and says update_failed.
    const first = await assignDeviceBatch(ctx(), me('owner'), { tenantId, deviceIds: [a.id] });
    const results: BatchResult[] = [];
    const codes: string[] = [];
    await handleChainRefusal(pool, first.batchId, { id: a.id, rustdesk_id: a.rustdeskId }, 1,
      new Error('lost'), results, (code) => codes.push(code));

    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({ status: 'update_failed', deviceId: a.id, ledgerSeq: expect.any(String) });
    expect(results[0].reason?.code).toBe('LEDGER_UNCONFIRMED');
    expect(codes).toEqual(['LEDGER_UNCONFIRMED']);
  });

  it('contract_theNachleseSaysLedgerFailedWhenTheChainCannotBeRead', async () => {
    const results: BatchResult[] = [];
    const codes: string[] = [];
    const spy = vi.spyOn(pool, 'query').mockRejectedValueOnce(new Error('database down'));
    await handleChainRefusal(pool, '22222222-2222-4222-8222-222222222222',
      { id: 'd', rustdesk_id: 'r' }, 1, new Error('whatever'), results, (code) => codes.push(code));
    spy.mockRestore();

    expect(results[0]).toMatchObject({ status: 'ledger_failed', reason: { code: 'LEDGER_UNCONFIRMED' } });
    expect(codes).toEqual(['LEDGER_UNCONFIRMED']);
  });
});

