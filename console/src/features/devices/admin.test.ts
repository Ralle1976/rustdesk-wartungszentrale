import { describe, expect, it } from 'vitest';
import type { Pool } from 'pg';
import type { PrismaClient } from '../../generated/prisma/client';
import type { AnchorSource } from '../ledger/ledger';
import { AdminError, addTenant, assignDevice, type AdminDb } from './admin';

const actor = { by: 'Operator', osUser: 'admin_user' };
const unusedPool = undefined as unknown as Pool;
const noAnchors: AnchorSource = { newest: async () => null };

describe('devices admin rules', () => {
  it('assignDevice_refusesAmbiguousTenantNamesAndUuidLookupsWithoutUuidShape', async () => {
    const queries: unknown[] = [];
    const prisma = {
      tenant: {
        findMany: async (args: unknown) => {
          queries.push(args);
          return [
            { id: 't1', name: 'Dup', kind: 'customer', contract_status: 'active' },
            { id: 't2', name: 'Dup', kind: 'customer', contract_status: 'active' },
          ];
        },
      },
    } as unknown as PrismaClient;
    const db: AdminDb = { pool: unusedPool, prisma };
    await expect(assignDevice(db, { rustdeskId: '1', uuidPrefix: '', tenant: 'Dup' }, actor, noAnchors)).rejects.toThrow(
      new AdminError('Der Name „Dup“ nennt mehrere Kunden. Die Kennung des Kunden angeben.'),
    );
    expect(queries[0]).toEqual({ where: { OR: [{ name: 'Dup' }] } });
  });

  it('addTenant_refusesSecondInternalBeforeTouchingLedger', async () => {
    const prisma = {
      tenant: {
        findFirst: async () => ({ id: 'intern-1', name: 'Intern', kind: 'internal' }),
      },
    } as unknown as PrismaClient;
    const db: AdminDb = { pool: unusedPool, prisma };
    await expect(addTenant(db, { name: 'Noch eins', kind: 'internal', contractStatus: 'active' }, actor, noAnchors)).rejects.toThrow(
      /bereits einen internen Kunden/,
    );
  });

  it('assignDevice_refusesCustomerTenantForInternalZone', async () => {
    const prisma = {
      tenant: {
        findMany: async () => [{ id: 't1', name: 'Kunde', kind: 'customer', contract_status: 'active' }],
      },
      device: {
        findMany: async () => [{ id: 'd1', rustdesk_id: '123', device_uuid: 'abc', zone: 'intern', state: 'pending', address_tag_last: null }],
      },
    } as unknown as PrismaClient;
    const db: AdminDb = { pool: unusedPool, prisma };
    await expect(assignDevice(db, { rustdeskId: '123', uuidPrefix: '', tenant: 'Kunde' }, actor, noAnchors)).rejects.toThrow(
      /Zone intern/,
    );
  });
});
