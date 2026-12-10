import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { unassignQuestion } from '../../app/geraete/devices-labels';
import { Refused } from '../auth/route';
import { unassignDeviceTenant } from '../admin/deviceUnassign';
import {
  CONNECTION_EVIDENCE_CLAUSES, UNASSIGN_GUARD_SENTENCE, unassignStateSentence, unassignVerdict,
} from './unassignRule';

// The rule of wave 7 in its pure parts (§4.2/4.3): what it allows, what it refuses and in which words —
// shared by the web path and the command line, so these sentences are asserted once, here. The database
// parts of the same steps stand in unassign.db.test.ts.
const tenants = [
  { id: 'aaaaaaaa-1111-2222-3333-0000abcd1111', kind: 'customer', name: 'Haus Nord', deviceCount: 2 },
];

describe('unassignVerdict', () => {
  it('allowsAnAssignedActiveDeviceAndCarriesTheTenantId', () => {
    expect(unassignVerdict({ state: 'active', tenant_id: 't-1' })).toEqual({ ok: true, tenantId: 't-1' });
  });

  it('allowsAnAssignedDisabledDeviceSoThatTheLockFallsWithTheAssignment (LR-3)', () => {
    expect(unassignVerdict({ state: 'disabled', tenant_id: 't-1' })).toEqual({ ok: true, tenantId: 't-1' });
  });

  it('refusesAWaitingDeviceThereIsNothingToTakeBack', () => {
    expect(unassignVerdict({ state: 'pending', tenant_id: null })).toEqual({ ok: false, reason: 'state', state: 'pending' });
  });

  it('refusesAStateItDoesNotKnow', () => {
    expect(unassignVerdict({ state: 'retired', tenant_id: 't-1' })).toEqual({ ok: false, reason: 'state', state: 'retired' });
  });

  it('refusesAnAssignedStateWhoseRowLostItsTenant', () => {
    expect(unassignVerdict({ state: 'active', tenant_id: null })).toEqual({ ok: false, reason: 'state', state: 'active' });
    expect(unassignVerdict({ state: 'disabled', tenant_id: null })).toEqual({ ok: false, reason: 'state', state: 'disabled' });
  });

  it('refusesInTheWordsOfTheStateOneSentenceForWebAndCommandLine', () => {
    expect(unassignStateSentence('pending')).toBe(
      'Das Gerät ist nicht zugeordnet (Zustand „pending“). Nur zugeordnete Geräte lassen sich zurücknehmen.',
    );
  });

  it('namesTheGuardRefusalAndWhatToDoInstead', () => {
    expect(UNASSIGN_GUARD_SENTENCE).toContain('Verbindungsnachweise in der Protokollkette');
    expect(UNASSIGN_GUARD_SENTENCE).toContain('sonst nachträglich leer');
    expect(UNASSIGN_GUARD_SENTENCE).toContain('Gerät stattdessen sperren');
  });
});

// The guard is clause for clause the filter of the connection view (migration 20261125140000_verbindung):
// the one place a later replacement by the view itself would touch. The test reads the migration and holds
// the constant against it, so a drift on either side fails here.
describe('CONNECTION_EVIDENCE_CLAUSES', () => {
  const migration = readFileSync(
    new URL('../../../prisma/migrations/20261125140000_verbindung/migration.sql', import.meta.url), 'utf8',
  );

  it('keepsEveryClauseOfTheViewFilterClauseForClause', () => {
    const anchors = [
      ["art = 'SESSION'", "art = 'SESSION'"],
      ["nutzlast->>'type' = 'connection'", "nutzlast->>'type' = 'connection'"],
      ["nutzlast->'reported'->>'action' IN ('new', 'close')", "action IN ('new', 'close')"],
      ["nutzlast->'reported'->>'conn_id' IS NOT NULL", 'conn_id IS NOT NULL'],
    ] as const;
    for (const [clause, anchor] of anchors) {
      expect(CONNECTION_EVIDENCE_CLAUSES).toContain(clause);
      expect(migration).toContain(anchor);
    }
  });

  it('readsTheTripleLikeTheViewColumnsDo (wave 6, E6)', () => {
    expect(CONNECTION_EVIDENCE_CLAUSES).toContain("nutzlast->'reported'->>'id' = $1");
    expect(migration).toContain("nutzlast->'reported'->>'id'                    AS rustdesk_id");
    expect(CONNECTION_EVIDENCE_CLAUSES).toContain("nutzlast->'reported'->>'uuid' = $2");
    expect(migration).toContain("nutzlast->'reported'->>'uuid'                  AS device_uuid");
    expect(CONNECTION_EVIDENCE_CLAUSES).toContain("nutzlast->'observed'->>'zone' = $3");
    expect(migration).toContain("nutzlast->'observed'->>'zone'                  AS zone");
  });
});

// The question of the row (§4.7, AT-W7-27): what it discloses, and what it keeps to the device's state.
describe('unassignQuestion', () => {
  const base = { hostname: 'Empfang PC', rustdeskId: '123456789', tenantId: tenants[0].id, tenantName: 'Haus Nord' };

  it('disclosesTheLockLiftAtADisabledDeviceAndTheMonitoringSilence (AT-W7-27)', () => {
    const question = unassignQuestion({ ...base, state: 'disabled' }, tenants);
    expect(question).toContain('War es gesperrt, wird auch die Sperre aufgehoben.');
    expect(question).toContain('meldet keine Sitzungsnachweise mehr');
    expect(question).toContain('verhindert das die Rücknahme');
    expect(question).toContain('Zuordnung von Gerät „Empfang PC“ (123456789) an Haus Nord');
  });

  it('keepsTheLockLineOutOfAnActiveDevice (AT-W7-27 Falsifikation)', () => {
    const question = unassignQuestion({ ...base, state: 'active' }, tenants);
    expect(question).toContain('meldet keine Sitzungsnachweise mehr');
    expect(question).not.toContain('gesperrt');
  });

  it('namesTheTenantLikeEverywhereOnThePageAndFallsBackToTheRowName (LR-6)', () => {
    const labeled = unassignQuestion({ ...base, state: 'active' }, tenants);
    expect(labeled).toContain('Haus Nord · Kunden-Zone · 2 Geräte · …1111');
    const unnamed = unassignQuestion({ ...base, tenantId: 'fremd-id', tenantName: null, state: 'active' }, tenants);
    expect(unnamed).toContain('an Mandant zurücknehmen');
  });
});

// The order of the steps (§4.4) at its three earliest refusals: the shape of the id, the row, the rule.
// The pool and the anchors stand as canaries: if the service reached them, the order would be broken.
describe('unassignDeviceTenant order of refusals', () => {
  const canary = () => { throw new Error('the service must not reach the chain before the rule has spoken'); };
  const ctx = (device: unknown) => ({
    prisma: { device: { findUnique: async () => device }, tenant: { findUnique: canary } },
    pool: { query: canary },
    anchors: { append: canary },
  }) as unknown as Parameters<typeof unassignDeviceTenant>[0];

  it('refusesAHandMadeIdBeforeAnythingIsRead (AT-W7-4)', async () => {
    const error = await unassignDeviceTenant(ctx(null), {} as never, { deviceId: 'kein-uuid' })
      .then(() => null, (caught: unknown) => caught as Refused);
    expect(error).toBeInstanceOf(Refused);
    expect([error!.status, error!.message]).toEqual([400, 'Ungültige Geräte-Kennung.']);
  });

  it('refusesAnUnknownDeviceWith404 (AT-W7-5)', async () => {
    const error = await unassignDeviceTenant(
      ctx(null),
      {} as never,
      { deviceId: '018c2d5e-1111-7000-8000-000000000001' },
    ).then(() => null, (caught: unknown) => caught as Refused);
    expect([error!.status, error!.message]).toEqual([404, 'Dieses Gerät wurde nicht gefunden.']);
  });

  it('refusesAWaitingDeviceBeforeTheGuardIsAsked (AT-W7-6)', async () => {
    const device = { id: 'd-1', state: 'pending', tenant_id: null };
    const error = await unassignDeviceTenant(
      ctx(device),
      {} as never,
      { deviceId: '018c2d5e-1111-7000-8000-000000000001' },
    ).then(() => null, (caught: unknown) => caught as Refused);
    expect(error).toBeInstanceOf(Refused);
    expect(error!.message).toBe(unassignStateSentence('pending'));
  });
});
