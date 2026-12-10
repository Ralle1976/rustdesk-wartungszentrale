import { describe, expect, it } from 'vitest';
import type { Pool } from 'pg';
import { assignDeviceBatch } from './deviceBatch';
import type { SignedIn } from '../auth/sessions';

// AT-W6-22, the flow at the pool double of the ledger tests: every device update follows only after the ledger
// client has returned, and no transaction reaches across a device. The double answers the statements of a
// successful append on an empty chain, so the append needs no anchor; the names of the statements and the
// prisma calls land in one shared timeline.
const TENANT_ID = '11111111-1111-4111-8111-111111111111';
const DEVICE_IDS = ['22222222-2222-4222-8222-222222222222', '33333333-3333-4333-8333-333333333333'];

const me = (): SignedIn => ({ personId: 'p1', name: 'Anna Beispiel', role: 'owner', sessionId: 's-1', verifiedAt: null });

function standIns(timeline: string[]) {
  let handedOut = false;
  const client = {
    async query(text: string): Promise<{ rows: unknown[] }> {
      const trimmed = text.trim();
      const name =
        trimmed === 'BEGIN' || trimmed === 'COMMIT'
          ? trimmed
          : trimmed.startsWith('SET LOCAL')
            ? 'LOCK TIMEOUT'
            : trimmed.startsWith('SELECT pg_advisory_xact_lock')
              ? 'LOCK'
              : trimmed.includes('ledger_counter')
                ? 'HEAD'
                : trimmed.startsWith('INSERT')
                  ? 'INSERT'
                  : `unknown: ${text}`;
      timeline.push(name);
      if (name.startsWith('unknown')) throw new Error(`no answer for the statement: ${text}`);
      return { rows: [] }; // the head of an empty chain: no anchor is needed
    },
    release: () => {
      if (!handedOut) throw new Error('Release called on client which has already been released to the pool');
      handedOut = false;
    },
  };
  const pool = {
    connect: async () => {
      handedOut = true;
      return client;
    },
  } as unknown as Pool;

  let next = 0;
  const prisma = {
    tenant: {
      findUnique: async () => ({ id: TENANT_ID, name: 'Haus Nord', kind: 'customer' }),
    },
    device: {
      findUnique: async ({ where }: { where: { id: string } }) => {
        timeline.push('device.findUnique');
        return DEVICE_IDS.includes(where.id)
          ? { id: where.id, rustdesk_id: '234567890', device_uuid: 'dXVpZA==', zone: 'kunden', state: 'pending', tenant_id: null }
          : null;
      },
      updateMany: async () => {
        timeline.push('device.updateMany');
        next += 1;
        return { count: 1 };
      },
    },
  };
  return { pool, prisma, assigned: () => next };
}

describe('the batch and the chain lock (AT-W6-22, unit)', () => {
  it('flow_everyDeviceUpdateFollowsTheReturnOfTheLedgerClient', async () => {
    const timeline: string[] = [];
    const { pool, prisma, assigned } = standIns(timeline);

    const outcome = await assignDeviceBatch(
      { prisma, pool, anchors: { newest: async () => null } } as unknown as Parameters<typeof assignDeviceBatch>[0],
      me(),
      { tenantId: TENANT_ID, deviceIds: DEVICE_IDS },
    );

    // The exact order per device: read, then the whole append in its own transaction, then the row.
    const oneDevice = ['device.findUnique', 'BEGIN', 'LOCK TIMEOUT', 'LOCK', 'HEAD', 'INSERT', 'COMMIT', 'device.updateMany'];
    expect(timeline).toEqual([...oneDevice, ...oneDevice]);
    // No transaction reaches across a device: every BEGIN stands after the update of the device before it.
    const begins = timeline.flatMap((name, i) => (name === 'BEGIN' ? [i] : []));
    const updates = timeline.flatMap((name, i) => (name === 'device.updateMany' ? [i] : []));
    expect(begins[1]).toBeGreaterThan(updates[0]);
    expect(outcome.summary.assigned).toBe(2);
    expect(assigned()).toBe(2);
  });
});
