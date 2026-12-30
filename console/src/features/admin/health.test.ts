import { describe, expect, it } from 'vitest';
import { type Pool } from 'pg';
import type { AnchorSource } from '../ledger/ledger';
import { readHealth } from './health';

type HealthCtx = { pool: Pool; anchors: AnchorSource };

const healthyPool = (): Pool =>
  ({ query: () => Promise.resolve({ rows: [{ '1': 1 }] }) } as unknown as Pool);
const brokenPool = (): Pool =>
  ({ query: () => Promise.reject(new Error('connection refused')) } as unknown as Pool);
const anchorMock = (next: Promise<unknown | null>): AnchorSource =>
  ({ newest: () => next } as unknown as AnchorSource);
const noAnchors = (): HealthCtx['anchors'] => anchorMock(Promise.resolve(null));
const anchorAtOne = (): HealthCtx['anchors'] =>
  anchorMock(Promise.resolve({ seq: 1n, hash: 'abc', count: 1, createdAt: '2026-12-01T10:00:00Z' }));
const brokenAnchors = (): HealthCtx['anchors'] =>
  anchorMock(Promise.reject(new Error('anchor file broken')));

describe('readHealth', () => {
  it('reportsEverythingHealthyWhenDbAndLedgerAndAnchorAreFine', async () => {
    const health = await readHealth({ pool: healthyPool(), anchors: anchorAtOne() });
    expect(health.ok).toBe(true);
    expect(health.database.ok).toBe(true);
    expect(health.ledger.headSeq).toBe('0');
    expect(health.ledger.anchorSeq).toBe('1');
    expect(typeof health.checkedAt).toBe('string');
  });

  it('reportsHealthyWithoutAnchorWhenChainIsEmpty', async () => {
    const health = await readHealth({ pool: healthyPool(), anchors: noAnchors() });
    expect(health.ok).toBe(true);
    expect(health.database.ok).toBe(true);
    expect(health.ledger.anchorSeq).toBeNull();
    expect(health.ledger.error).toBeUndefined();
  });

  it('marksDatabaseDownWhenPoolQueryFails', async () => {
    const health = await readHealth({ pool: brokenPool(), anchors: noAnchors() });
    expect(health.ok).toBe(false);
    expect(health.database.ok).toBe(false);
    expect(health.database.error).toBe('connection refused');
  });

  it('marksLedgerUnhealthyWhenAnchorIsBroken', async () => {
    const health = await readHealth({ pool: healthyPool(), anchors: brokenAnchors() });
    expect(health.ok).toBe(false);
    expect(health.database.ok).toBe(true);
    expect(health.ledger.error).toBe('anchor file broken');
  });

  it('returnsNonZeroHeadWhenDatabaseHasEntries', async () => {
    const pool = { query: () => Promise.resolve({ rows: [{ seq: '42', hash: 'deadbeef', count: '42' }] }) } as unknown as Pool;
    const health = await readHealth({ pool, anchors: noAnchors() });
    expect(health.ledger.headSeq).toBe('42');
    expect(health.ledger.headHash).toBe('deadbeef');
    expect(health.ledger.totalEntries).toBe(42);
  });
});
