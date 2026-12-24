import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Pool } from 'pg';
import { readAddressChange, readDeviceDetail, readDeviceHistory, DEVICE_ID_RE } from './detail';

const dir = path.dirname(fileURLToPath(import.meta.url));

// A pool that records what it is asked and answers with what the test gives it: the shape of the SQL is the
// contract (AT-W6-33), so the test reads the questions, not the rows.
function recordingPool(rows: unknown[] = []) {
  const asked: { text: string; values: unknown[] }[] = [];
  const pool = {
    async query(text: string, values: unknown[] = []) {
      asked.push({ text, values });
      return { rows };
    },
  } as unknown as Pool;
  return { pool, asked };
}

describe('device detail readers', () => {
  it('history reads the console id exactly, without COUNT, DISTINCT, OFFSET or ILIKE (AT-W6-33)', async () => {
    const { pool, asked } = recordingPool();
    const entries = await readDeviceHistory(pool, 'd1', 25);
    expect(entries).toEqual([]);
    expect(asked).toHaveLength(1);
    const { text, values } = asked[0];
    expect(text).toContain("art = 'ADMIN'");
    expect(text).toContain("nutzlast->'device'->>'id' = $1");
    expect(text).toContain('ORDER BY seq DESC LIMIT $2');
    expect(values).toEqual(['d1', 25]);
    for (const banned of ['ILIKE', 'COUNT(', 'DISTINCT', 'OFFSET']) {
      expect(text).not.toContain(banned);
    }
  });

  it('address change reads the exact triple of the row and nothing wider (AT-W6-15)', async () => {
    const { pool, asked } = recordingPool([{ received_at: '2026-12-10T08:00:00.000Z' }]);
    const read = await readAddressChange(pool, { rustdeskId: '123456789', deviceUuid: 'u1', zone: 'kunden' });
    expect(read).toEqual({ changed: true, receivedAt: '2026-12-10T08:00:00.000Z' });
    const { text, values } = asked[0];
    expect(text).toContain("art = 'SESSION'");
    expect(text).toContain("nutzlast->'observed'->>'address_changed' = 'true'");
    expect(text).toContain("nutzlast->'reported'->>'id' = $1");
    expect(text).toContain("nutzlast->'reported'->>'uuid' = $2");
    expect(text).toContain("nutzlast->'observed'->>'zone' = $3");
    expect(text).toContain('ORDER BY seq DESC LIMIT 1');
    expect(values).toEqual(['123456789', 'u1', 'kunden']);
  });

  it('address change stays empty when the chain holds no entry for the row', async () => {
    const { pool } = recordingPool();
    const read = await readAddressChange(pool, { rustdeskId: '123456789', deviceUuid: 'u1', zone: 'kunden' });
    expect(read).toEqual({ changed: false, receivedAt: null });
  });

  it('the form of the URL is a UUID and nothing else', () => {
    expect(DEVICE_ID_RE.test('9d2f6c3a-1b2c-4d5e-8f90-a1b2c3d4e5f6')).toBe(true);
    expect(DEVICE_ID_RE.test('123456789')).toBe(false);
    expect(DEVICE_ID_RE.test('')).toBe(false);
    expect(DEVICE_ID_RE.test('9d2f6c3a-1b2c-4d5e-8f90-a1b2c3d4e5f6; drop')).toBe(false);
  });
});

// The static proof of AT-W6-13: the page and its readers import no write function from features/admin — the
// file reads their import lists and refuses any import from that folder at all.
describe('the detail page imports', () => {
  const page = readFileSync(path.join(dir, '../../app/geraete/[id]/page.tsx'), 'utf8');
  const readers = readFileSync(path.join(dir, 'detail.ts'), 'utf8');

  it('import nothing from features/admin', () => {
    for (const source of [page, readers]) {
      expect(source).not.toMatch(/from '\.\..*features\/admin/);
    }
  });

  it('import no session or alarm report loader either', () => {
    // The page shows sessions over the view `verbindung` alone (§3.2.2): no reader of the report kinds appears.
    expect(page).not.toMatch(/connection|file|alarm/i);
  });
});

describe('readDeviceDetail', () => {
  it('maps the row and its tenant, and returns null for an unknown id', async () => {
    const device = {
      id: 'd1',
      rustdesk_id: '123456789',
      device_uuid: 'u1',
      zone: 'kunden',
      state: 'pending',
      hostname: 'Rechner A',
      os: 'Windows 11',
      cpu: null,
      memory: null,
      username: null,
      client_version: null,
      address_tag_last: null,
      first_seen_at: new Date('2026-12-01T10:00:00Z'),
      last_seen_at: new Date('2026-12-10T08:30:00Z'),
      tenant: { id: 't1', name: 'Haus Nord', kind: 'customer', contract_status: 'active' },
      group: { id: 'g1', name: 'Büro' },
      alias: null,
      notes: null,
      management_mode: 'oss_only',
    };
    const prisma = {
      device: {
        findUnique: async ({ where }: { where: { id: string } }) => (where.id === 'd1' ? device : null),
      },
    };
    const read = await readDeviceDetail({ prisma } as unknown as Parameters<typeof readDeviceDetail>[0], 'd1');
    expect(read).toEqual({
      id: 'd1',
      rustdeskId: '123456789',
      deviceUuid: 'u1',
      zone: 'kunden',
      state: 'pending',
      hostname: 'Rechner A',
      os: 'Windows 11',
      cpu: null,
      memory: null,
      username: null,
      clientVersion: null,
      addressTagLast: null,
      firstSeenAt: '2026-12-01T10:00:00.000Z',
      lastSeenAt: '2026-12-10T08:30:00.000Z',
      tenant: { id: 't1', name: 'Haus Nord', kind: 'customer', contractStatus: 'active' },
      group: { id: 'g1', name: 'Büro' },
      alias: null,
      notes: null,
      managementMode: 'oss_only',
    });
    expect(await readDeviceDetail({ prisma } as unknown as Parameters<typeof readDeviceDetail>[0], 'missing')).toBeNull();
  });
});
