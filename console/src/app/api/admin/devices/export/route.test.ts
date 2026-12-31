import { createHash } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Context } from '../../../../../features/auth/context';
import { COOKIE } from '../../../../../features/auth/sessions';
import type { AdminDeviceRow } from '../../../../../features/admin/devices';
import { POST as exportPost } from './route';

const TOKEN = 'c'.repeat(64);
const TOKEN_HASH = createHash('sha256').update(TOKEN, 'utf8').digest('hex');

const state = vi.hoisted(() => ({
  cookie: null as string | null,
  devices: [] as AdminDeviceRow[],
}));

vi.mock('next/headers', () => ({
  headers: async () => new Headers(state.cookie === null ? {} : { cookie: state.cookie }),
}));

vi.mock('../../../../../features/auth/context', () => ({
  context: async () => {
    const now = new Date();
    const session = {
      id: 's-1',
      person_id: 'p-1',
      token_hash: TOKEN_HASH,
      user_agent: null,
      created_at: now,
      last_seen_at: now,
      ended_at: null,
      verified_at: now,
      person: { name: 'Anna Beispiel', role: 'owner', state: 'active' },
    };
    return {
      pool: {},
      anchors: { newest: async () => null },
      prisma: {
        console_session: {
          findUnique: async ({ where }: { where: { token_hash: string } }) =>
            where.token_hash === TOKEN_HASH ? session : null,
          update: async () => session,
        },
      },
    } as unknown as Context;
  },
}));

vi.mock('../../../../../features/admin/devices', () => ({
  listAdminDevices: async () => ({
    devices: state.devices,
    tenants: [],
    summary: { total: state.devices.length, online: 0, pending: 0, offline: 0, disabled: 0, addressAlarms: 0 },
  }),
}));

vi.mock('../../../../../features/ledger/ledger', () => ({
  appendLedger: async () => ({ seq: 77n }),
}));

const makeDevice = (over: Partial<AdminDeviceRow> = {}): AdminDeviceRow => ({
  id: 'd-1',
  rustdeskId: '100000001',
  deviceUuid: 'MDAwMDAwMDAtMDAwMC00MDAwLTgwMDAtMDAwMDAwMDAwMDAx',
  zone: 'kunden',
  state: 'active',
  onlineStatus: 'online',
  tenantId: 't-1',
  tenantName: 'Musterbau GmbH',
  tenantKind: 'customer',
  groupId: 'g-1',
  groupName: 'Büro Nord',
  managementMode: 'oss_only',
  alias: null,
  notes: null,
  hostname: 'NORD-01',
  os: 'Windows 11',
  cpu: null,
  memory: null,
  username: null,
  clientVersion: null,
  firstSeenAt: '2026-12-01T08:00:00.000Z',
  lastSeenAt: '2026-12-10T08:00:00.000Z',
  addressTagLast: null,
  addressChanged: false,
  ...over,
});

beforeEach(() => {
  state.cookie = `${COOKIE}=${TOKEN}`;
  state.devices = [
    makeDevice({ id: 'd-1', rustdeskId: '100000001', tenantId: 't-1', groupId: 'g-1', hostname: 'NORD-01' }),
    makeDevice({ id: 'd-2', rustdeskId: '100000002', tenantId: 't-1', groupId: 'g-2', hostname: 'SUED-01' }),
    makeDevice({
      id: 'd-3',
      rustdeskId: '100000003',
      zone: 'intern',
      tenantId: 't-int',
      tenantKind: 'internal',
      groupId: null,
      hostname: 'INTERN-01',
    }),
  ];
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('POST /api/admin/devices/export', () => {
  it('filtersByTenantIdAndGroupIdAndInternalUngrouped', async () => {
    const reqGroup = new Request('https://console.test/api/admin/devices/export', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ format: 'json', search: '', zone: 'all', status: 'all', tenantId: 't-1', groupId: 'g-1' }),
    });
    const resGroup = await exportPost(reqGroup);
    expect(resGroup.status).toBe(200);
    const bodyGroup = (await resGroup.json()) as { count: number; devices: AdminDeviceRow[]; filter: Record<string, unknown> };
    expect(bodyGroup.count).toBe(1);
    expect(bodyGroup.devices.map((d) => d.id)).toEqual(['d-1']);
    expect(bodyGroup.filter).toMatchObject({ tenantId: 't-1', groupId: 'g-1' });

    const reqInternal = new Request('https://console.test/api/admin/devices/export', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ format: 'json', search: '', zone: 'all', status: 'all', groupId: '__internal__' }),
    });
    const resInternal = await exportPost(reqInternal);
    expect(resInternal.status).toBe(200);
    const bodyInternal = (await resInternal.json()) as { count: number; devices: AdminDeviceRow[] };
    expect(bodyInternal.count).toBe(1);
    expect(bodyInternal.devices.map((d) => d.id)).toEqual(['d-3']);
  });
});
