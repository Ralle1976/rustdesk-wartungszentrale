import { createHash } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { PrismaPg } from '@prisma/adapter-pg';
import { Client } from 'pg';
import { PrismaClient } from '../../generated/prisma/client';
import { endEverySession, endSession, listSessions, openSession, signedIn } from './sessions';
import { startTestDb, type TestDb } from '../../../tests/db/testdb';

const NOW = new Date('2026-11-26T10:00:00.000Z');
const minutes = (count: number): Date => new Date(NOW.getTime() + count * 60_000);

let db!: TestDb;
let owner!: Client;
let prisma!: PrismaClient;

beforeAll(async () => {
  db = await startTestDb();
  owner = new Client({ connectionString: db.ownerUrl });
  prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: db.appUrl }) });
  await owner.connect();
});

afterAll(async () => {
  await prisma?.$disconnect();
  await owner?.end();
  await db?.stop();
});

beforeEach(async () => {
  await owner.query('TRUNCATE public.sso_identity, public.console_session, public.passkey, public.invitation, public.recovery_code, public.person');
});

let n = 0;
const person = (state = 'active') =>
  prisma.person.create({ data: { name: `Person ${++n}`, role: 'technician', state, created_at: NOW } });
const sessions = () => prisma.console_session.findMany();

it('openSession_storesOnlyTheHash', async () => {
  const who = await person();
  const { token, sessionId } = await openSession({ prisma }, who.id, 'Mozilla/5.0 (Windows NT 10.0) Firefox/140.0', NOW);
  expect(token).toMatch(/^[0-9a-f]{64}$/);
  expect(await prisma.console_session.findUniqueOrThrow({ where: { id: sessionId } })).toMatchObject({
    person_id: who.id,
    token_hash: createHash('sha256').update(token, 'utf8').digest('hex'),
    user_agent: 'Mozilla/5.0 (Windows NT 10.0) Firefox/140.0',
    created_at: NOW, last_seen_at: NOW, verified_at: NOW, ended_at: null,
  });
  // The token itself is nowhere in the row.
  expect(JSON.stringify(await sessions())).not.toContain(token);
});

it('signedIn_touchesTheSessionAndNamesThePerson', async () => {
  const who = await person();
  const { token } = await openSession({ prisma }, who.id, 'x'.repeat(200), NOW);
  const later = minutes(29);
  expect(await signedIn({ prisma }, token, later)).toMatchObject({ personId: who.id, name: who.name, role: 'technician', verifiedAt: NOW });
  // Every request moves the time of inactivity, and a long user agent is cut to its column.
  expect(await sessions()).toMatchObject([{ last_seen_at: later, user_agent: 'x'.repeat(120) }]);
  // A token that is not one, or nobody's: nobody.
  expect(await signedIn({ prisma }, 'abc', NOW)).toBeNull();
  expect(await signedIn({ prisma }, '0'.repeat(64), NOW)).toBeNull();
  expect(await signedIn({ prisma }, null, NOW)).toBeNull();
});

it('session_endsAfterTheIdleTime', async () => {
  const who = await person();
  const { token } = await openSession({ prisma }, who.id, null, NOW);
  expect(await signedIn({ prisma }, token, minutes(30))).not.toBeNull();
  // The stored time moves back by hand, as it would after half an hour without a request.
  await prisma.console_session.updateMany({ data: { last_seen_at: new Date(NOW.getTime() - 31 * 60_000) } });
  expect(await signedIn({ prisma }, token, NOW)).toBeNull();
});

it('session_endsAfterTwelveHours', async () => {
  const who = await person();
  const { token } = await openSession({ prisma }, who.id, null, NOW);
  const late = minutes(12 * 60);
  await prisma.console_session.updateMany({ data: { last_seen_at: new Date(late.getTime() - 60_000) } });
  expect(await signedIn({ prisma }, token, late)).not.toBeNull();
  const later = new Date(late.getTime() + 2_000);
  await prisma.console_session.updateMany({ data: { last_seen_at: new Date(later.getTime() - 60_000) } });
  expect(await signedIn({ prisma }, token, later)).toBeNull();
});

it('signedIn_refusesASwitchedOffPersonAndAnEndedSession', async () => {
  const who = await person();
  const { token, sessionId } = await openSession({ prisma }, who.id, null, NOW);
  await prisma.person.update({ where: { id: who.id }, data: { state: 'disabled' } });
  expect(await signedIn({ prisma }, token, NOW)).toBeNull();
  await prisma.person.update({ where: { id: who.id }, data: { state: 'active' } });
  await endSession({ prisma }, sessionId, NOW);
  expect(await signedIn({ prisma }, token, NOW)).toBeNull();
  // A session that merely ran out of time is still listed as open until it is ended.
  expect(await listSessions({ prisma }, who.id, NOW)).toHaveLength(0);
});

it('listSessions_showsTheValidSessionsOfOnePerson', async () => {
  const who = await person();
  const other = await person();
  await openSession({ prisma }, who.id, null, NOW);
  await openSession({ prisma }, other.id, null, NOW);
  // Ran out of time half an hour ago: not shown.
  const old = await openSession({ prisma }, who.id, null, new Date(NOW.getTime() - 2 * 3_600_000));
  expect(await listSessions({ prisma }, who.id, NOW)).toHaveLength(1);
  expect(await listSessions({ prisma }, other.id, NOW)).toHaveLength(1);
  expect(old.sessionId).not.toBe((await listSessions({ prisma }, who.id, NOW))[0].id);
});

it('endEverySession_endsTheSessionsOfOnePersonAlone', async () => {
  const who = await person();
  const other = await person();
  const mine = await openSession({ prisma }, who.id, null, NOW);
  await openSession({ prisma }, other.id, null, NOW);
  await endEverySession({ prisma }, who.id, NOW);
  expect(await signedIn({ prisma }, mine.token, NOW)).toBeNull();
  expect(await listSessions({ prisma }, who.id, NOW)).toHaveLength(0);
  expect(await listSessions({ prisma }, other.id, NOW)).toHaveLength(1);
});
