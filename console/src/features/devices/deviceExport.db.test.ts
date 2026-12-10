import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { Client, type Pool } from 'pg';
import { startTestDb, testPool, type TestDb } from '../../../tests/db/testdb';
import { resetLedger } from '../../../tests/db/helpers';
import { queryAuditLedger } from '../audit/service';
import { Refused } from '../auth/route';
import type { SignedIn } from '../auth/sessions';
import { FileAnchors } from '../ledger/anchors';
import { appendLedger, createAnchor, verifyLedger } from '../ledger/ledger';
import { exportDevices } from './deviceExport';
import { EMPTY_DEVICE_FILTER, type DeviceFilter } from './deviceList';

let db!: TestDb;
let owner!: Client;
let pool!: Pool;
// The client of the console, signed in as wartung_app like the application. It is loaded after the migrations of
// the test database ran; its type is the one the console carries.
type ConsolePrisma = (typeof import('../../lib/prisma'))['prisma'];
let prisma!: ConsolePrisma;
let anchors: FileAnchors;

const UUID_ONE = 'MDAwMDAwMDAtMDAwMC00MDAwLTgwMDAtMDAwMDAwMDAwMDAx';
const UUID_TWO = 'MTAwMDAwMDAtMDAwMC00MDAwLTgwMDAtMDAwMDAwMDAwMDAx';

beforeAll(async () => {
  db = await startTestDb();
  owner = new Client({ connectionString: db.ownerUrl });
  pool = testPool(db.appUrl);
  await owner.connect();
  // The client of the console, signed in as wartung_app like the application; it reads the device model after
  // the migrations of this test database ran.
  process.env.APP_DATABASE_URL = db.appUrl;
  ({ prisma } = await import('../../lib/prisma'));
  anchors = new FileAnchors(join(await mkdtemp(join(tmpdir(), 'wartungszentrale-devices-export-')), 'ankers.jsonl'));
  await anchors.append(await createAnchor(pool, anchors));
});

afterAll(async () => {
  await prisma?.$disconnect();
  await Promise.all([owner?.end(), pool?.end()]);
  await db?.stop();
  if (anchors) await rm(dirname(anchors.path), { recursive: true, force: true });
});

beforeEach(async () => {
  await resetLedger(owner);
  await owner.query('DELETE FROM public.device');
  // The internal customer of the migration stays. The customers of the tests go.
  await owner.query("DELETE FROM tenant WHERE kind = 'customer'");
});

// The person in front of the export. Only the role and the name reach the file and the ledger.
const me = (role: string): SignedIn => ({
  personId: 'p1',
  name: 'Anna Beispiel',
  role,
  sessionId: 's-1',
  verifiedAt: null,
});
const ctx = () => ({ pool, prisma, anchors });
const filter = (other: Partial<DeviceFilter> = {}): DeviceFilter => ({ ...EMPTY_DEVICE_FILTER, ...other });

type Seeded = {
  rustdeskId?: string;
  uuid?: string;
  zone?: 'kunden' | 'intern';
  state?: 'pending' | 'active' | 'disabled';
  tenant?: string | null;
  hostname?: string | null;
  lastSeenAt?: string | null;
};

// A device as the endpoints leave it: the customer is made first, the device follows with its identity and its
// inventory.
const seed = async (other: Seeded = {}): Promise<{ id: string; rustdeskId: string }> => {
  const rustdeskId = other.rustdeskId ?? '234567890';
  const tenantName = other.tenant === undefined ? 'Musterbau GmbH' : other.tenant;
  let tenantId: string | null = null;
  if (tenantName !== null) {
    const created = await owner.query<{ id: string }>(
      `INSERT INTO public.tenant (kind, name, contract_status) VALUES ('customer', $1, 'active') RETURNING id`,
      [tenantName],
    );
    tenantId = created.rows[0].id;
  }
  const zone = other.zone ?? 'kunden';
  const { rows } = await owner.query<{ id: string }>(
    `INSERT INTO public.device
       (rustdesk_id, device_uuid, zone, state, tenant_id, hostname, os, cpu, memory, username, client_version,
        first_seen_at, last_seen_at)
     VALUES ($1, $2, $3, $4, $5, $6, 'Windows 11', 'AMD Ryzen 7', '32 GB', 'a.beispiel', '1.5.3',
             now() - interval '1 day', $7)
     RETURNING id`,
    [
      rustdeskId,
      other.uuid ?? UUID_ONE,
      zone,
      other.state ?? 'active',
      tenantId,
      other.hostname === undefined ? 'BERLIN-CAD-01' : other.hostname,
      other.lastSeenAt === undefined ? new Date().toISOString() : other.lastSeenAt,
    ],
  );
  return { id: rows[0].id, rustdeskId };
};

describe('the export of the device inventory', () => {
  it('deviceExport_refusesTheRolesThatTakeNoFile', async () => {
    await seed();
    await expect(exportDevices(ctx(), me('technician'), filter(), 'csv')).rejects.toBeInstanceOf(Refused);
    await expect(exportDevices(ctx(), me('observer'), filter(), 'json')).rejects.toBeInstanceOf(Refused);
    // A refused export leaves no entry: nobody read anything.
    const queried = await queryAuditLedger(pool, { action: 'device_export' });
    expect(queried.entries).toHaveLength(0);
  });

  it('deviceExport_handsTheCsvWithItsRowsAndItsLedgerEntry', async () => {
    await seed();
    await seed({ rustdeskId: '123456789', uuid: UUID_TWO, zone: 'intern', state: 'pending', tenant: null, hostname: null });
    const exported = await exportDevices(ctx(), me('owner'), filter(), 'csv');
    expect(exported.contentType).toBe('text/csv; charset=utf-8');
    expect(exported.exportedCount).toBe(2);
    expect(Number(exported.ledgerSeq)).toBeGreaterThan(0);
    expect(exported.body.charCodeAt(0)).toBe(0xfeff);
    expect(exported.body).toContain('RustDesk-ID,Hostname,Zone,Mandant,Status');
    expect(exported.body).toContain('BERLIN-CAD-01');
    expect(exported.body).toContain('Kunden-Zone');
    expect(exported.body).toContain('Musterbau GmbH');
    expect(exported.body).toContain('online');
    expect(exported.body).toContain('Interne Zone');
    expect(exported.body).toContain('wartend');
    // The export itself stands in the chain, under the name of the one who read it, with the filter it read.
    const queried = await queryAuditLedger(pool, { action: 'device_export' });
    expect(queried.entries).toHaveLength(1);
    expect(queried.entries[0].actor).toBe('Anna Beispiel');
    expect(queried.entries[0].payload).toMatchObject({
      format: 'csv',
      row_count: 2,
      filter: { search: null, zone: 'all', status: 'all' },
    });
    expect(await verifyLedger(pool)).toEqual({ ok: true, checked: 1 });
  });

  it('deviceExport_carriesTheFilterItWasReadWith', async () => {
    await seed();
    await seed({ rustdeskId: '123456789', uuid: UUID_TWO, zone: 'intern', state: 'pending', tenant: null, hostname: 'HAUS-01' });
    const bySearch = await exportDevices(ctx(), me('owner'), filter({ search: 'berlin' }), 'csv');
    expect(bySearch.exportedCount).toBe(1);
    expect(bySearch.body).toContain('BERLIN-CAD-01');
    expect(bySearch.body).not.toContain('HAUS-01');
    const byZone = await exportDevices(ctx(), me('owner'), filter({ zone: 'intern' }), 'csv');
    expect(byZone.exportedCount).toBe(1);
    expect(byZone.body).toContain('HAUS-01');
    // The filter stands in the entry of the chain, so the reading says what it covered. The chain is read newest
    // first, so the zone export stands on top.
    const queried = await queryAuditLedger(pool, { action: 'device_export' });
    expect(queried.entries).toHaveLength(2);
    expect((queried.entries[0].payload as { filter: { zone: string } }).filter.zone).toBe('intern');
  });

  it('deviceExport_namesTheAddressChangeOfTheList', async () => {
    const changed = await seed();
    // The list marks a device whose address tag changed; the flag comes from the reports in the chain.
    await appendLedger(
      pool,
      {
        kind: 'SESSION',
        payload: {
          type: 'connection',
          device: { id: changed.id, rustdesk_id: changed.rustdeskId },
          observed: { address_changed: true },
        },
      },
      anchors,
    );
    const exported = await exportDevices(ctx(), me('admin'), filter(), 'csv');
    const row = exported.body.slice(1).split('\r\n')[1];
    expect(row.endsWith(',ja')).toBe(true);
    expect(exported.body).toContain(',ja');
    // The export entry of the chain follows the report; both stand under their own kind.
    await expect(verifyLedger(pool)).resolves.toMatchObject({ ok: true });
  });

  it('deviceExport_handsTheJsonWithWhoReadIt', async () => {
    await seed();
    const exported = await exportDevices(ctx(), me('auditor'), filter({ zone: 'kunden' }), 'json');
    expect(exported.contentType).toBe('application/json; charset=utf-8');
    expect(exported.filename).toMatch(/^wartungszentrale-geraete-.*\.json$/);
    const proof = JSON.parse(exported.body) as {
      exportedBy: { name: string; role: string };
      exportEntrySeq: string;
      count: number;
      filter: { search: string; zone: string; status: string };
      devices: { rustdeskId: string; zone: string; onlineStatus: string }[];
    };
    expect(proof.exportedBy).toEqual({ name: 'Anna Beispiel', role: 'auditor' });
    expect(proof.exportEntrySeq).toBe(exported.ledgerSeq);
    expect(proof.count).toBe(1);
    expect(proof.filter).toEqual({ search: '', zone: 'kunden', status: 'all' });
    expect(proof.devices[0]).toMatchObject({ rustdeskId: '234567890', zone: 'kunden', onlineStatus: 'online' });
  });
});
