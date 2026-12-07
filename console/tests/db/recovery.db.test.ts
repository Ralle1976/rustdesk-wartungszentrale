import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { PrismaPg } from '@prisma/adapter-pg';
import { Client, Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { PrismaClient } from '../../src/generated/prisma/client';
import { hashSecret } from '../../src/features/auth/secrets';
import type { AdminDb } from '../../src/features/devices/admin';
import { FileAnchors } from '../../src/features/ledger/anchors';
import { createAnchor } from '../../src/features/ledger/ledger';
import { addPerson } from '../../src/features/persons/admin';
import { createRecoveryCodes, recoverWithCode } from '../../src/features/persons/recovery';
import { resetLedger } from './helpers';
import { NOW, activeOwner, key, self } from './persons';
import { startTestDb, type TestDb } from './testdb';

const LATER = new Date('2026-11-26T12:00:00.000Z');
const CODE = /^[0-9a-f]{8}(-[0-9a-f]{8}){3}$/;

let db!: TestDb;
let owner!: Client;
let pool!: Pool;
let prisma!: PrismaClient;
let model!: AdminDb;
let anchors!: FileAnchors;

beforeAll(async () => {
  db = await startTestDb();
  owner = new Client({ connectionString: db.ownerUrl });
  pool = new Pool({ connectionString: db.appUrl });
  prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: db.appUrl }) });
  await owner.connect();
  anchors = new FileAnchors(join(await mkdtemp(join(tmpdir(), 'wartungszentrale-recovery-')), 'ankers.jsonl'));
  await anchors.append(await createAnchor(pool, anchors));
  model = { pool, prisma };
});

afterAll(async () => {
  await prisma?.$disconnect();
  await Promise.all([owner?.end(), pool?.end()]);
  await db?.stop();
  if (anchors) await rm(dirname(anchors.path), { recursive: true, force: true });
});

beforeEach(async () => {
  await resetLedger(owner);
  await owner.query('TRUNCATE public.sso_identity, public.recovery_code, public.invitation, public.console_session, public.passkey, public.person');
});

const ledger = async (): Promise<string[]> =>
  (await pool.query<{ type: string }>("SELECT nutzlast->>'type' AS type FROM public.ledger_entry ORDER BY seq")).rows.map((row) => row.type);
const rowOf = async (code: string): Promise<string> =>
  (await prisma.recovery_code.findFirstOrThrow({ where: { code_hash: hashSecret(code) } })).id;

it('createRecoveryCodes_makesTenCodesAndStoresOnlyTheirHashes', async () => {
  const owner = await activeOwner(model, anchors);
  const codes = await createRecoveryCodes(model, { personId: owner.id }, self(owner), anchors, NOW);
  expect(codes).toHaveLength(10);
  expect(new Set(codes).size).toBe(10);
  for (const code of codes) expect(code).toMatch(CODE);
  const { rows } = await pool.query<{ code_hash: string }>('SELECT code_hash FROM recovery_code');
  expect(rows.map((row) => row.code_hash).sort()).toEqual(codes.map(hashSecret).sort());
  // Neither the database nor the chain holds a code.
  const all = JSON.stringify(rows) + JSON.stringify(await ledger()) + JSON.stringify(await prisma.recovery_code.findMany());
  for (const code of codes) expect(all).not.toContain(code.replaceAll('-', ''));
  expect((await ledger()).at(-1)).toBe('recovery_codes_created');
});

it('recoverWithCode_storesAKeyAndUsesTheCode', async () => {
  const who = await activeOwner(model, anchors);
  const [first] = await createRecoveryCodes(model, { personId: who.id }, self(who), anchors, NOW);
  const code = await rowOf(first ?? '');
  expect(await recoverWithCode(model, { personId: who.id, recoveryCodeId: code, key: key('schluessel-neu') }, self(who), anchors, LATER)).toEqual({ codesLeft: 9 });
  expect(await prisma.recovery_code.findUniqueOrThrow({ where: { id: code } })).toMatchObject({ used_at: LATER });
  expect(await prisma.passkey.count({ where: { person_id: who.id, revoked_at: null } })).toBe(2);
  const { rows } = await pool.query<{ nutzlast: Record<string, unknown> }>('SELECT nutzlast FROM public.ledger_entry ORDER BY seq DESC LIMIT 1');
  expect(rows[0].nutzlast).toMatchObject({
    type: 'recovery', person: { name: 'Ralle', role: 'owner' }, passkey: { device_type: 'singleDevice', backed_up: false }, codes_left: 9, by: 'Ralle', by_role: 'owner',
  });
  // The code is used: the next recovery with it is refused, and nothing is stored.
  await expect(recoverWithCode(model, { personId: who.id, recoveryCodeId: code, key: key('schluessel-noch') }, self(who), anchors, LATER)).rejects.toThrow('bereits benutzt');
  expect(await prisma.passkey.count({ where: { person_id: who.id } })).toBe(2);
});

it('recoverWithCode_refusesTheCodeOfAnotherPerson', async () => {
  const who = await activeOwner(model, anchors);
  const [first] = await createRecoveryCodes(model, { personId: who.id }, self(who), anchors, NOW);
  const other = (await addPerson(model, { name: 'Admina', role: 'admin' }, self(who), anchors, NOW)).person;
  const code = await rowOf(first ?? '');
  // Not the owner: the codes are the owner's.
  await expect(recoverWithCode(model, { personId: other.id, recoveryCodeId: code, key: key('schluessel-x') }, self(other), anchors, LATER)).rejects.toThrow('nur für den Eigentümer');
  expect(await prisma.recovery_code.findUniqueOrThrow({ where: { id: code } })).toMatchObject({ used_at: null });
});

it('recoverWithCode_refusesASwitchedOffOwner', async () => {
  const who = await activeOwner(model, anchors);
  const [first] = await createRecoveryCodes(model, { personId: who.id }, self(who), anchors, NOW);
  const code = await rowOf(first ?? '');
  await prisma.person.update({ where: { id: who.id }, data: { state: 'disabled' } });
  await expect(recoverWithCode(model, { personId: who.id, recoveryCodeId: code, key: key('schluessel-x') }, self(who), anchors, LATER)).rejects.toThrow('ist gesperrt');
  expect(await prisma.passkey.count({ where: { person_id: who.id } })).toBe(1);
});
