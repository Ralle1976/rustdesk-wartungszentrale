import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { PrismaPg } from '@prisma/adapter-pg';
import { Client, Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { PrismaClient } from '../../src/generated/prisma/client';
import { hashSecret } from '../../src/features/auth/secrets';
import { openSession } from '../../src/features/auth/sessions';
import type { AdminDb } from '../../src/features/devices/admin';
import { FileAnchors } from '../../src/features/ledger/anchors';
import { createAnchor, type AnchorSource } from '../../src/features/ledger/ledger';
import { addPerson, bootstrapOwner, carrierNamed, listPersons, resetPasskey, setPersonState } from '../../src/features/persons/admin';
import { createRecoveryCodes } from '../../src/features/persons/recovery';
import { registerPasskey } from '../../src/features/persons/register';
import type { PersonRecord } from '../../src/features/persons/entry';
import { resetLedger } from './helpers';
import { KEY, LINE, NOW, activeOwner, key, openWord, self } from './persons';
import { startTestDb, type TestDb } from './testdb';

const WORD = /^[0-9a-f]{5}(-[0-9a-f]{5}){3}$/;
const QUARTER = new Date('2026-11-26T10:15:00.000Z');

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
  // The store as the rollout leaves it: the first anchor on the empty chain.
  anchors = new FileAnchors(join(await mkdtemp(join(tmpdir(), 'wartungszentrale-persons-')), 'ankers.jsonl'));
  await anchors.append(await createAnchor(pool, anchors));
  model = { pool, prisma };
});

afterAll(async () => {
  await prisma?.$disconnect();
  await Promise.all([owner?.end(), pool?.end()]);
  await db?.stop();
  if (anchors) await rm(dirname(anchors.path), { recursive: true, force: true });
});

// Back to nothing, whatever a test left behind. The anchor of the empty chain stays valid for every chain from there.
beforeEach(async () => {
  await resetLedger(owner);
  await owner.query('TRUNCATE public.sso_identity, public.recovery_code, public.invitation, public.console_session, public.passkey, public.person');
});

const ledger = async (): Promise<Record<string, unknown>[]> =>
  (await pool.query<{ nutzlast: Record<string, unknown> }>('SELECT nutzlast FROM public.ledger_entry ORDER BY seq')).rows.map((row) => row.nutzlast);
// Registers a further key for a person with the word that is open for them.
const register = async (person: PersonRecord, credential: string): Promise<void> => {
  await registerPasskey(model, { personId: person.id, invitationId: await openWord(model, person.id), key: key(credential) }, self(person), anchors, NOW);
};

it('bootstrapOwner_makesTheFirstOwnerWithAWord', async () => {
  const done = await bootstrapOwner(model, { name: '  Ralle  ' }, LINE, anchors, NOW);
  expect(done.person).toMatchObject({ name: 'Ralle', role: 'owner', state: 'invited' });
  expect(done.word).toMatch(WORD);
  expect(done.expiresAt).toEqual(QUARTER);
  expect(await prisma.invitation.findFirstOrThrow({ where: { person_id: done.person.id } })).toMatchObject({
    kind: 'bootstrap', word_hash: hashSecret(done.word.toUpperCase()), used_at: null, expires_at: QUARTER,
  });
  // Only the hash is stored.
  const { rows } = await pool.query<{ word_hash: string }>('SELECT word_hash FROM invitation');
  expect(rows.map((row) => row.word_hash)).not.toContain(done.word);
  expect(await ledger()).toEqual([{
    type: 'person_add', person: { id: done.person.id, name: 'Ralle', role: 'owner' }, by: null, by_id: null, by_role: null, os_user: 'root', verified_at: null,
  }]);
});

it('bootstrapOwner_refusesASecondOwner', async () => {
  await activeOwner(model, anchors);
  await expect(bootstrapOwner(model, { name: 'Zweiter' }, LINE, anchors)).rejects.toThrow('Es gibt bereits einen Eigentümer');
  expect(await prisma.person.count()).toBe(1);
  // The refusal came first: nothing of the attempt reached the chain.
  expect((await ledger()).map((entry) => entry.type)).toEqual(['person_add', 'passkey_add', 'person_enable']);
});

it('addPerson_needsAnActiveOwnerOrAdminWhoCarriesIt', async () => {
  // An owner without a key is not active and carries nothing.
  const owner = (await bootstrapOwner(model, { name: 'Ralle' }, LINE, anchors, NOW)).person;
  await expect(addPerson(model, { name: 'Admina', role: 'admin' }, self(owner), anchors)).rejects.toThrow('keine aktive Person');
  await expect(carrierNamed(model, 'Niemand', 'root')).rejects.toThrow('Es gibt keine Person');
  expect(await prisma.person.count()).toBe(1);

  await register(owner, 'schluessel-1');
  const carrier = await carrierNamed(model, ' Ralle ', 'root');
  expect(carrier).toMatchObject({ by: 'Ralle', byRole: 'owner', osUser: 'root', verifiedAt: null });
  // The owner comes from person bootstrap alone; a role that does not exist is refused.
  for (const role of ['owner', 'root', '']) {
    await expect(addPerson(model, { name: 'X', role }, carrier, anchors)).rejects.toThrow('Die Rolle muss');
  }
  await expect(addPerson(model, { name: '   ', role: 'admin' }, carrier, anchors)).rejects.toThrow('Der Name muss');
  expect(await prisma.person.count()).toBe(1);

  const done = await addPerson(model, { name: 'Admina', role: ' admin ' }, carrier, anchors, NOW);
  expect(done.person).toMatchObject({ name: 'Admina', role: 'admin', state: 'invited' });
  expect((await prisma.invitation.findFirstOrThrow({ where: { person_id: done.person.id } })).kind).toBe('invite');
  expect((await ledger()).at(-1)).toMatchObject({
    type: 'person_add', person: { name: 'Admina', role: 'admin' }, by: 'Ralle', by_id: owner.id, by_role: 'owner', os_user: 'root', verified_at: null,
  });
  // The same name again is the same person: the entry stays as the record of the attempt.
  await expect(addPerson(model, { name: 'Admina', role: 'admin' }, carrier, anchors)).rejects.toThrow('wurde nicht gespeichert');
  expect(await prisma.person.count()).toBe(2);
});

it('registerPasskey_storesTheKeyUsesTheWordAndEnablesThePerson', async () => {
  const first = (await bootstrapOwner(model, { name: 'Ralle' }, LINE, anchors, NOW)).person;
  await registerPasskey(model, { personId: first.id, invitationId: await openWord(model, first.id), key: key('schluessel-1') }, self({ ...first, role: 'owner', state: 'invited' }), anchors, new Date('2026-11-26T10:05:00.000Z'));
  expect(await prisma.passkey.findMany()).toMatchObject([{
    person_id: first.id, credential_id: 'schluessel-1', public_key: 'cHJ1ZWZ1bmc', counter: 0n, transports: 'usb', device_type: 'singleDevice', backed_up: false, revoked_at: null,
  }]);
  expect(await prisma.invitation.findMany()).toMatchObject([{ kind: 'bootstrap', used_at: new Date('2026-11-26T10:05:00.000Z') }]);
  expect(await prisma.person.findUniqueOrThrow({ where: { id: first.id } })).toMatchObject({ state: 'active' });
  expect((await ledger()).map((entry) => entry.type)).toEqual(['person_add', 'passkey_add', 'person_enable']);
  expect((await ledger())[1]).toMatchObject({
    type: 'passkey_add', person: { id: first.id, name: 'Ralle', role: 'owner' },
    passkey: { aaguid: KEY.aaguid, device_type: 'singleDevice', backed_up: false }, by: 'Ralle', by_role: 'owner', os_user: null,
  });
  // The word is used: a second key with it is refused, and nothing is stored.
  const used = (await prisma.invitation.findFirstOrThrow()).id;
  await expect(registerPasskey(model, { personId: first.id, invitationId: used, key: key('schluessel-2') }, self({ ...first, role: 'owner', state: 'active' }), anchors, new Date('2026-11-26T10:05:00.000Z'))).rejects.toThrow('bereits benutzt');
  expect(await prisma.passkey.count()).toBe(1);
});

it('registerPasskey_refusesAWordThatRanOutWhileTheKeyWasMade', async () => {
  const first = (await bootstrapOwner(model, { name: 'Ralle' }, LINE, anchors, NOW)).person;
  // The word was valid when the registration began and ran out before the key was there.
  await expect(registerPasskey(model, { personId: first.id, invitationId: await openWord(model, first.id), key: key('schluessel-1') }, self(first), anchors, QUARTER))
    .rejects.toThrow('abgelaufen');
  expect(await prisma.passkey.count()).toBe(0);
  expect(await prisma.invitation.findMany()).toMatchObject([{ used_at: null }]);
  expect(await prisma.person.findUniqueOrThrow({ where: { id: first.id } })).toMatchObject({ state: 'invited' });
});

it('registerPasskey_refusesALockedPerson', async () => {
  const owner = await activeOwner(model, anchors);
  const guest = await addPerson(model, { name: 'Techniker', role: 'technician' }, self(owner), anchors, NOW);
  await setPersonState(model, { personId: guest.person.id, state: 'disabled' }, self(owner), anchors, NOW);
  // Switching off lets the word run out. A word that is still open must not help either.
  const word = await prisma.invitation.findFirstOrThrow({ where: { person_id: guest.person.id } });
  await prisma.invitation.update({ where: { id: word.id }, data: { expires_at: QUARTER } });
  await expect(registerPasskey(model, { personId: guest.person.id, invitationId: word.id, key: key('schluessel-2') }, self(guest.person), anchors, NOW))
    .rejects.toThrow('gesperrt');
  expect(await prisma.passkey.count()).toBe(1);
  // The refusal came first: nothing of the attempt reached the chain, only the registration of the owner stands there.
  expect((await ledger()).filter((entry) => entry.type === 'passkey_add')).toHaveLength(1);
});

it('setPersonState_switchesOffAndOnAndLetsTheWordsExpire', async () => {
  const owner = await activeOwner(model, anchors);
  const admin = await addPerson(model, { name: 'Admina', role: 'admin' }, self(owner), anchors, NOW);
  await register(admin.person, 'schluessel-2');
  const invited = await addPerson(model, { name: 'Techniker', role: 'technician' }, self(owner), anchors, NOW);
  const later = new Date('2026-11-26T10:20:00.000Z');

  await expect(setPersonState(model, { personId: owner.id, state: 'disabled' }, self(owner), anchors, later)).rejects.toThrow('Den Eigentümer');
  // Who carries the change has to be an owner or an admin.
  await expect(setPersonState(model, { personId: admin.person.id, state: 'disabled' }, self(invited.person), anchors, later)).rejects.toThrow('Nur ein Eigentümer oder Admin');
  // An invited person has no key and cannot be switched on.
  await expect(setPersonState(model, { personId: invited.person.id, state: 'active' }, self(owner), anchors, later)).rejects.toThrow('hat keinen Passkey');
  // Switching off lets the open word expire.
  expect(await setPersonState(model, { personId: invited.person.id, state: 'disabled' }, self(owner), anchors, later)).toMatchObject({ state: 'disabled' });
  expect(await prisma.invitation.findMany({ where: { person_id: invited.person.id } })).toMatchObject([{ expires_at: later }]);
  // Off and on again, each with its entry that names who carried it.
  expect(await setPersonState(model, { personId: admin.person.id, state: 'disabled' }, self(owner), anchors, later)).toMatchObject({ state: 'disabled' });
  await expect(setPersonState(model, { personId: admin.person.id, state: 'disabled' }, self(owner), anchors, later)).rejects.toThrow('ist bereits gesperrt');
  expect((await setPersonState(model, { personId: admin.person.id, state: 'active' }, self(owner), anchors, later)).state).toBe('active');
  expect((await ledger()).slice(-2)).toMatchObject([
    { type: 'person_disable', person: { name: 'Admina' }, by: 'Ralle', by_role: 'owner', verified_at: null },
    { type: 'person_enable', person: { name: 'Admina' }, by: 'Ralle' },
  ]);
  await expect(setPersonState(model, { personId: 'unbekannt', state: 'active' }, self(owner), anchors)).rejects.toThrow('gibt es nicht');
});

it('resetPasskey_withdrawsTheKeysAndEndsTheSessions', async () => {
  const owner = await activeOwner(model, anchors);
  const admin = await addPerson(model, { name: 'Admina', role: 'admin' }, self(owner), anchors, NOW);
  await register(admin.person, 'schluessel-2');
  await openSession(model, admin.person.id, null, NOW);
  const later = new Date('2026-11-26T10:30:00.000Z');
  await expect(resetPasskey(model, { personId: owner.id }, self(owner), anchors, later)).rejects.toThrow('Den Passkey des Eigentümers');
  const done = await resetPasskey(model, { personId: admin.person.id }, self(owner), anchors, later);
  expect(done).toMatchObject({ person: { id: admin.person.id, state: 'active' }, expiresAt: new Date('2026-11-26T10:45:00.000Z') });
  expect(done.word).toMatch(WORD);
  expect(await prisma.passkey.findMany({ where: { person_id: admin.person.id } })).toMatchObject([{ credential_id: 'schluessel-2', revoked_at: later }]);
  expect(await prisma.console_session.findMany({ where: { person_id: admin.person.id } })).toMatchObject([{ ended_at: later }]);
  expect((await ledger()).at(-1)).toMatchObject({ type: 'passkey_reset', person: { name: 'Admina' }, revoked: 1, by: 'Ralle', by_role: 'owner' });
  // The person registers a new key with the new word and stays active.
  await register(admin.person, 'schluessel-3');
  expect(await prisma.person.findUniqueOrThrow({ where: { id: admin.person.id } })).toMatchObject({ state: 'active' });
  expect(await prisma.passkey.count({ where: { person_id: admin.person.id, revoked_at: null } })).toBe(1);
});

it('listPersons_countsKeysAndCodes', async () => {
  const owner = await activeOwner(model, anchors);
  const technician = await addPerson(model, { name: 'Techniker', role: 'technician' }, self(owner), anchors, NOW);
  await register(technician.person, 'schluessel-2');
  await addPerson(model, { name: 'Leserin', role: 'observer' }, self(owner), anchors, NOW);
  expect(await listPersons(model)).toMatchObject([
    { name: 'Leserin', role: 'observer', state: 'invited', keys: 0, codesLeft: null },
    { name: 'Ralle', role: 'owner', state: 'active', keys: 1, codesLeft: 0 },
    { name: 'Techniker', role: 'technician', state: 'active', keys: 1, codesLeft: null },
  ]);
  await createRecoveryCodes(model, { personId: owner.id }, self(owner), anchors, NOW);
  expect((await listPersons(model)).find((row) => row.name === 'Ralle')?.codesLeft).toBe(10);
});

it('addPerson_writesTheLedgerFirst', async () => {
  const owner = await activeOwner(model, anchors);
  const stuck: AnchorSource = { newest: async () => { throw new Error('kein Kettenstand lesbar'); } };
  await expect(addPerson(model, { name: 'Admina', role: 'admin' }, self(owner), stuck)).rejects.toThrow('kein Kettenstand');
  expect(await prisma.person.count()).toBe(1);
  expect(await prisma.invitation.count({ where: { used_at: null } })).toBe(0);
});
