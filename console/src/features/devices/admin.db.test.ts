import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { Client } from 'pg';
import { startTestDb, type TestDb } from '../../../tests/db/testdb';
import { refusedBy, resetLedger } from '../../../tests/db/helpers';
import { FileAnchors } from '../ledger/anchors';
import { createAnchor, verifyLedger } from '../ledger/ledger';
import { AdminError, addTenant, assignDevice, type AdminDb, type Actor } from './admin';
import { TENANT_NAME_SENTENCE } from './tenantRule';
import { ensureDevice, type DeviceContext } from './store';

let db!: TestDb;
let owner!: Client;
let admin!: AdminDb;
let anchors: FileAnchors;
const actor: Actor = { by: 'Operator', osUser: 'admin_user' };
const customer = { name: 'Müller GmbH', kind: 'customer' as const, contractStatus: 'active' };
// Two devices with the same RustDesk ID, told apart by the UUID. The UUIDs have the form of the client: Base64 text.
const ONE = 'MDAwMDAwMDAtMDAwMC00MDAwLTgwMDAtMDAwMDAwMDAwMDAx';
const TWO = 'MTAwMDAwMDAtMDAwMC00MDAwLTgwMDAtMDAwMDAwMDAwMDAx';

beforeAll(async () => {
  db = await startTestDb();
  owner = new Client({ connectionString: db.ownerUrl });
  await owner.connect();
  process.env.APP_DATABASE_URL = db.appUrl;
  const [{ pool }, { prisma }] = await Promise.all([import('../../lib/db'), import('../../lib/prisma')]);
  admin = { pool, prisma };
  // The source of production, with a file of its own for this test, holding the first anchor on the empty chain as
  // the rollout makes it. Without an anchor nothing is appended to a chain that has entries (stage 2A).
  anchors = new FileAnchors(join(await mkdtemp(join(tmpdir(), 'wartungszentrale-admin-')), 'ankers.jsonl'));
  await anchors.append(await createAnchor(pool, anchors));
});

afterAll(async () => {
  await admin?.prisma.$disconnect();
  await Promise.all([admin?.pool.end(), owner?.end()]);
  await db?.stop();
  if (anchors) await rm(dirname(anchors.path), { recursive: true, force: true });
});

beforeEach(async () => {
  await resetLedger(owner);
  await owner.query('TRUNCATE device');
  // The internal customer of the migration stays. The customers of the tests go.
  await owner.query("DELETE FROM tenant WHERE kind = 'customer'");
});

// A device that waits for its assignment.
const waiting = (uuid: string, zone: DeviceContext['zone'] = 'kunden') =>
  ensureDevice(
    { ...admin, zone, addressTag: '0123456789abcdef', tagOf: () => '0000000000000000', anchors, admitRegistration: async () => {}, admitAppend: async () => {} },
    { id: '123456789', uuid },
  );

describe('addTenant', () => {
  it('addTenant_writesTheLedgerFirst', async () => {
    const result = await addTenant(admin, customer, actor, anchors);
    expect(result.ledgerSeq).toBe(1n);
    expect(await admin.prisma.tenant.findMany({ where: { kind: 'customer' } }))
      .toMatchObject([{ id: result.tenantId, name: 'Müller GmbH', kind: 'customer', contract_status: 'active' }]);
    const { rows } = await admin.pool.query<{ art: string; nutzlast: unknown }>('SELECT art, nutzlast FROM public.ledger_entry');
    expect(rows).toEqual([{
      art: 'ADMIN',
      nutzlast: {
        type: 'tenant_add', tenant: { id: result.tenantId, name: 'Müller GmbH', kind: 'customer', contract_status: 'active' },
        by: 'Operator', os_user: 'admin_user',
      },
    }]);
  });

  it('addTenant_storesWhatTheRuleMakesOfTheInput', async () => {
    // What the operator typed, and what the rule of the page makes of it: the row and the entry carry the latter.
    const result = await addTenant(admin, { name: '  Nordwerk GmbH  ', kind: 'customer', contractStatus: `  ${'x'.repeat(80)}  ` }, actor, anchors);
    expect(result).toMatchObject({ ledgerSeq: 1n, name: 'Nordwerk GmbH', contractStatus: 'x'.repeat(64) });
    expect(await admin.prisma.tenant.findMany({ where: { kind: 'customer' } }))
      .toMatchObject([{ id: result.tenantId, name: 'Nordwerk GmbH', contract_status: 'x'.repeat(64) }]);
    const { rows } = await admin.pool.query<{ nutzlast: unknown }>('SELECT nutzlast FROM public.ledger_entry');
    expect(rows[0].nutzlast).toMatchObject({
      tenant: { id: result.tenantId, name: 'Nordwerk GmbH', kind: 'customer', contract_status: 'x'.repeat(64) },
    });
    expect(await verifyLedger(admin.pool)).toEqual({ ok: true, checked: 1 });
  });

  it('addTenant_fallsBackToTheActiveStatusWithoutOne', async () => {
    const result = await addTenant(admin, { name: 'Haus Nord', kind: 'customer' }, actor, anchors);
    expect(result.contractStatus).toBe('active');
    expect(await admin.prisma.tenant.findUnique({ where: { id: result.tenantId } })).toMatchObject({ contract_status: 'active' });
  });

  it('addTenant_refusesWhatThePageRefusesBeforeItWritesTheEntry', async () => {
    // Too long for the column, and a control character: the page refuses both, and so does the command line —
    // before the entry, so that a tenant nobody may make leaves no trace in the chain.
    for (const name of ['x'.repeat(201), 'Müller\u0007 GmbH', '   ']) {
      const error = await refusedBy(addTenant(admin, { name, kind: 'customer', contractStatus: 'active' }, actor, anchors));
      expect(error).toBeInstanceOf(AdminError);
      expect(error.message).toBe(TENANT_NAME_SENTENCE);
      // The message names the rule, never the text that was refused.
      expect(error.message).not.toContain('xxxxxxxxxx');
    }
    expect(await admin.prisma.tenant.count({ where: { kind: 'customer' } })).toBe(0);
    expect((await admin.pool.query('SELECT seq FROM public.ledger_entry')).rowCount).toBe(0);
  });

  it('addTenant_refusesASecondInternalCustomer', async () => {
    const error = await refusedBy(addTenant(admin, { name: 'Noch eins', kind: 'internal', contractStatus: 'active' }, actor, anchors));
    expect(error).toBeInstanceOf(AdminError);
    expect(error.message).toContain('bereits einen internen Kunden');
    // Refused before anything was written: no entry, and still exactly one internal customer.
    expect((await admin.pool.query('SELECT seq FROM public.ledger_entry')).rowCount).toBe(0);
    expect(await admin.prisma.tenant.count({ where: { kind: 'internal' } })).toBe(1);
  });
});

describe('assignDevice', () => {
  it('assignDevice_setsTenantAndStateAndWritesTheLedger', async () => {
    const { tenantId } = await addTenant(admin, customer, actor, anchors);
    const device = await waiting(ONE);
    const args = { rustdeskId: '123456789', uuidPrefix: '', tenant: 'Müller GmbH' };
    const result = await assignDevice(admin, args, actor, anchors);
    expect(result).toMatchObject({ ledgerSeq: 2n, device: { id: device.id, state: 'active', tenant_id: tenantId } });
    expect(await admin.prisma.device.findUnique({ where: { id: device.id }, include: { tenant: true } }))
      .toMatchObject({ state: 'active', tenant: { name: 'Müller GmbH' } });
    const { rows } = await admin.pool.query<{ nutzlast: unknown }>('SELECT nutzlast FROM public.ledger_entry WHERE seq = 2');
    expect(rows[0].nutzlast).toEqual({
      type: 'device_assign',
      device: { id: device.id, rustdesk_id: '123456789', device_uuid: ONE, zone: 'kunden' },
      tenant: { id: tenantId, name: 'Müller GmbH', kind: 'customer' },
      by: 'Operator',
      os_user: 'admin_user',
    });
  });

  it('assignDevice_refusesAnInternalDeviceForACustomer', async () => {
    await addTenant(admin, customer, actor, anchors);
    const device = await waiting(ONE, 'intern');
    const error = await refusedBy(assignDevice(admin, { rustdeskId: '123456789', uuidPrefix: '', tenant: 'Müller GmbH' }, actor, anchors));
    expect(error).toBeInstanceOf(AdminError);
    expect(error.message).toContain('Zone intern');
    expect(await admin.prisma.device.findUnique({ where: { id: device.id } })).toMatchObject({ state: 'pending', tenant_id: null });
    expect((await admin.pool.query('SELECT seq FROM public.ledger_entry')).rowCount).toBe(1);
  });

  it('assignDevice_tellsWaitingDevicesApartByTheUuid', async () => {
    await addTenant(admin, customer, actor, anchors);
    await waiting(ONE);
    await waiting(TWO);
    const args = { rustdeskId: '123456789', uuidPrefix: '', tenant: 'Müller GmbH' };
    const ambiguous = await refusedBy(assignDevice(admin, args, actor, anchors));
    // The beginnings of the UUID stand between brackets, to be copied whole.
    expect(ambiguous.message).toContain('2 wartende Geräte ([MDAwMDAwMDAt], [MTAwMDAwMDAt])');
    await assignDevice(admin, { ...args, uuidPrefix: 'MTAw' }, actor, anchors);
    const states = await admin.prisma.device.findMany({ orderBy: { device_uuid: 'asc' }, select: { device_uuid: true, state: true } });
    expect(states).toEqual([{ device_uuid: ONE, state: 'pending' }, { device_uuid: TWO, state: 'active' }]);
  });

  it('assignDevice_refusesWhatIsNotWaiting', async () => {
    await addTenant(admin, customer, actor, anchors);
    const unknown = await refusedBy(assignDevice(admin, { rustdeskId: '998877665', uuidPrefix: '', tenant: 'Müller GmbH' }, actor, anchors));
    expect(unknown.message).toContain('kein wartendes Gerät');
    const unknownTenant = await refusedBy(assignDevice(admin, { rustdeskId: '123456789', uuidPrefix: '', tenant: 'Niemand' }, actor, anchors));
    expect(unknownTenant.message).toContain('keinen Kunden');
    await waiting(ONE);
    const args = { rustdeskId: '123456789', uuidPrefix: '', tenant: 'Müller GmbH' };
    await assignDevice(admin, args, actor, anchors);
    const again = await refusedBy(assignDevice(admin, args, actor, anchors));
    expect(again.message).toContain('nicht wartend');
    // The refusals appended nothing; only the tenant and the one assignment are in the chain.
    expect((await admin.pool.query('SELECT seq FROM public.ledger_entry')).rowCount).toBe(2);
  });
});
