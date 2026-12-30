import { userInfo } from 'node:os';
import { parseArgs } from 'node:util';
import { AdminError, type AdminDb } from '../features/devices/admin';
import { CONNECTIONS_PER_PAGE } from '../features/devices/connections';
import type { TenantKind } from '../features/devices/identity';
import { alarmLine, alarmOf } from '../features/ledger/alarms';
import { nameProblem } from '../features/persons/admin';
import { describeFailure } from '../lib/failure';
import { anchorCreate } from './anchor';
import { connectionList } from './connection';
import { deviceAssign, deviceList, deviceLock, deviceUnlock, deviceUnassign } from './device';
import { personAdd, personBootstrap, personList, personLock, personPasskeyReset, personUnlock } from './person';
import { tenantAdd } from './tenant';

type Command =
  | { name: 'device_list' }
  | { name: 'device_assign'; rustdeskId: string; uuidPrefix: string; tenant: string; by: string }
  | { name: 'device_lock'; rustdeskId: string; uuidPrefix: string; by: string }
  | { name: 'device_unlock'; rustdeskId: string; uuidPrefix: string; by: string }
  | { name: 'device_unassign'; rustdeskId: string; uuidPrefix: string; by: string }
  | { name: 'tenant_add'; tenantName: string; kind: TenantKind; status: string | undefined; by: string }
  | { name: 'connection_list'; rustdeskId: string; limit: number; page: number }
  | { name: 'anchor_create' }
  | { name: 'person_bootstrap'; personName: string }
  | { name: 'person_add'; personName: string; role: string; by: string }
  | { name: 'person_list' }
  | { name: 'person_lock'; personName: string; by: string }
  | { name: 'person_unlock'; personName: string; by: string }
  | { name: 'person_passkey_reset'; personName: string; by: string };

// Every option a command may know. Which ones a command takes says its case in readCommand.
const OPTIONS = {
  by: { type: 'string' }, uuid: { type: 'string' }, kind: { type: 'string' }, status: { type: 'string' },
  device: { type: 'string' }, limit: { type: 'string' }, page: { type: 'string' }, name: { type: 'string' },
} as const;

// A call the command line does not understand; the usage follows the message.
export class UsageError extends Error {}

const USAGE = `Aufruf:
  npm run cli -- device list
  npm run cli -- device assign <rustdeskId> <tenant> --by <name> [--uuid <anfangDerUuid>]
  npm run cli -- device lock <rustdeskId> --by <name> [--uuid <anfangDerUuid>]
  npm run cli -- device unlock <rustdeskId> --by <name> [--uuid <anfangDerUuid>]
  npm run cli -- device unassign <rustdeskId> --by <name> [--uuid <anfangDerUuid>]
  npm run cli -- tenant add <name> --kind customer --by <name> [--status <text>]
  npm run cli -- connection list [--device <rustdeskId>] [--limit <zahl>] [--page <zahl>]
  npm run cli -- anchor create
  npm run cli -- person bootstrap --name <name>
  npm run cli -- person add <name> <role> --by <name>
  npm run cli -- person list
  npm run cli -- person lock <name> --by <name>
  npm run cli -- person unlock <name> --by <name>
  npm run cli -- person passkey-reset <name> --by <name>

<tenant> ist der Name oder die Kennung eines Kunden. --by nennt, wer die Änderung trägt (1 bis 100 Zeichen, keine
Steuerzeichen); der Name und das Konto des Betriebssystems stehen in der Protokollkette. --uuid unterscheidet Geräte mit derselben RustDesk-ID.
Einen internen Kunden gibt es genau einmal, die Migration hat ihn angelegt. connection list zeigt 100 Zeilen je
Seite, höchstens 1000, und zwar die ältesten zuerst; die Weboberfläche zeigt unter /sitzungen die neuesten zuerst.
anchor create prüft zuerst die ganze Kette und hängt dann ihren aktuellen Kopf an die Datei
des Kettenstands. tenant add legt den Kunden mit denselben Regeln an wie die Seite /geraete: Der Name wird
getrimmt und muss 1 bis 200 Zeichen ohne Steuerzeichen haben, der Vertragsstatus wird getrimmt und auf 64 Zeichen
gekürzt, ohne --status gilt active; ein abgelehnter Name schreibt keinen Eintrag in die Kette.
person bootstrap legt den Eigentümer an, einmalig; person add eine weitere Person (admin,
technician, auditor oder observer), getragen von der Person aus --by. Beide drucken ein Einrichtungswort, das 15 Minuten
gilt und einmal auf /einrichtung eingegeben wird. device lock und person lock gelten auch, wenn die Weboberfläche
ausgefallen ist (Ausfallplan, Fall 1 und Fall 4); person unlock braucht einen Passkey, eine SSO-Verknüpfung oder
ein offenes Einrichtungswort aus person passkey-reset, device unlock einen Kunden.`;

// The message of parseArgs is English and has changed between versions of Node. Only the option is taken from it.
function describeParseError(error: unknown): string {
  const { code, message } = error as { code?: string; message: string };
  const option = /(--[a-z-]+)/.exec(message)?.[1];
  if (code === 'ERR_PARSE_ARGS_INVALID_OPTION_VALUE') return `Die Angabe ${option ?? 'letzte'} braucht einen Wert`;
  return `Unbekannte Angabe: ${option ?? 'ein Aufruf, den die Kommandozeile nicht kennt'}`;
}

// Options and positional arguments, read with the parser of Node. It refuses an option that does not exist and one without a value.
function read(args: string[]): { values: Record<string, string | undefined>; positional: string[] } {
  try {
    const { values, positionals } = parseArgs({ args, options: OPTIONS, allowPositionals: true });
    return { values, positional: positionals };
  } catch (error) {
    throw new UsageError(describeParseError(error));
  }
}

// One call, checked. Everything else is a UsageError, and the usage follows the message.
function readCommand(argv: string[]): Command {
  const [group, action, ...rest] = argv;
  const call = `${group ?? ''} ${action ?? ''}`.trim();
  const { values, positional } = read(rest);
  const allow = (...names: string[]) => {
    const unknown = Object.keys(values).find((name) => !names.includes(name));
    if (unknown) throw new UsageError(`${call} kennt --${unknown} nicht`);
  };
  const needs = (count: number) => {
    if (positional.length !== count) throw new UsageError(`${call} erwartet ${count} ${count === 1 ? 'Angabe' : 'Angaben'}`);
    if (positional.some((part) => part.trim() === '')) throw new UsageError(`${call}: eine Angabe ist leer`);
  };
  const by = (): string => {
    const value = values.by?.trim();
    if (!value) throw new UsageError('--by nennt, wer die Änderung trägt');
    // The name stands in the chain for good, so the rule of a person's name holds for every command.
    const problem = nameProblem(value);
    if (problem) throw new UsageError(problem);
    return value;
  };
  const number = (name: 'limit' | 'page'): number => {
    const value = values[name];
    if (value === undefined) return name === 'limit' ? CONNECTIONS_PER_PAGE : 1;
    if (!/^[1-9]\d*$/.test(value)) throw new UsageError(`--${name} braucht eine ganze Zahl ab 1`);
    return Number(value);
  };

  switch (call) {
    case 'device list':
      allow();
      needs(0);
      return { name: 'device_list' };
    case 'device assign':
      allow('by', 'uuid');
      needs(2);
      return { name: 'device_assign', rustdeskId: positional[0], uuidPrefix: values.uuid ?? '', tenant: positional[1], by: by() };
    case 'device lock':
    case 'device unlock':
    case 'device unassign':
      allow('by', 'uuid');
      needs(1);
      return {
        name: call === 'device lock' ? 'device_lock' : call === 'device unlock' ? 'device_unlock' : 'device_unassign',
        rustdeskId: positional[0], uuidPrefix: values.uuid ?? '', by: by(),
      };
    case 'tenant add': {
      allow('kind', 'status', 'by');
      needs(1);
      const kind = values.kind;
      if (kind !== 'customer' && kind !== 'internal') throw new UsageError('--kind customer oder --kind internal angeben');
      // The status goes as it was given: the rule of the tenant (tenantRule.ts) cuts it and falls back to active.
      return { name: 'tenant_add', tenantName: positional[0], kind, status: values.status, by: by() };
    }
    case 'connection list':
      allow('device', 'limit', 'page');
      needs(0);
      return { name: 'connection_list', rustdeskId: values.device ?? '', limit: number('limit'), page: number('page') };
    case 'anchor create':
      allow();
      needs(0);
      return { name: 'anchor_create' };
    case 'person bootstrap': {
      allow('name');
      needs(0);
      const personName = values.name?.trim();
      if (!personName) throw new UsageError('person bootstrap braucht --name <name>');
      return { name: 'person_bootstrap', personName };
    }
    case 'person add':
      allow('by');
      needs(2);
      return { name: 'person_add', personName: positional[0], role: positional[1], by: by() };
    case 'person list':
      allow();
      needs(0);
      return { name: 'person_list' };
    case 'person lock':
    case 'person unlock':
    case 'person passkey-reset':
      allow('by');
      needs(1);
      return {
        name: call === 'person lock' ? 'person_lock' : call === 'person unlock' ? 'person_unlock' : 'person_passkey_reset',
        personName: positional[0], by: by(),
      };
  }
  throw new UsageError(argv.length === 0 ? 'Kein Aufruf' : `Unbekannter Aufruf: ${argv.join(' ')}`);
}

async function main(argv: string[]): Promise<number> {
  const command = readCommand(argv);
  // Signed in as wartung_app, like the application, for the models and for the ledger alike.
  const [{ pool }, { prisma }, { fileAnchors }] = await Promise.all([
    import('../lib/db'), import('../lib/prisma'), import('../features/ledger/anchors'),
  ]);
  const db: AdminDb = { pool, prisma };
  const anchors = fileAnchors();
  // The account of the operating system comes from the system, never from an argument.
  const actor = { by: 'by' in command ? command.by : '', osUser: userInfo().username };
  try {
    switch (command.name) {
      case 'device_list':
        console.log(await deviceList(db));
        break;
      case 'device_assign':
        console.log(await deviceAssign(db, command, actor, anchors));
        break;
      case 'device_lock':
        console.log(await deviceLock(db, command, actor, anchors));
        break;
      case 'device_unlock':
        console.log(await deviceUnlock(db, command, actor, anchors));
        break;
      case 'device_unassign':
        console.log(await deviceUnassign(db, command, actor, anchors));
        break;
      case 'tenant_add':
        console.log(await tenantAdd(db, command, actor, anchors));
        break;
      case 'connection_list':
        console.log(await connectionList(pool, command));
        break;
      case 'anchor_create':
        console.log(await anchorCreate(pool, anchors));
        break;
      case 'person_bootstrap':
        console.log(await personBootstrap(db, { name: command.personName }, anchors));
        break;
      case 'person_add':
        console.log(await personAdd(db, command, anchors));
        break;
      case 'person_list':
        console.log(await personList(db));
        break;
      case 'person_lock':
        console.log(await personLock(db, command, anchors));
        break;
      case 'person_unlock':
        console.log(await personUnlock(db, command, anchors));
        break;
      case 'person_passkey_reset':
        console.log(await personPasskeyReset(db, command, anchors));
        break;
    }
  } finally {
    await Promise.all([pool.end(), prisma.$disconnect()]);
  }
  return 0;
}

try {
  process.exitCode = await main(process.argv.slice(2));
} catch (error) {
  if (error instanceof AdminError || error instanceof UsageError) {
    // German text for the operator.
    console.error(`Fehler: ${error.message}`);
  } else {
    // An alarm of the ledger names its code. Every other failure: name and code only, because the message of a
    // database error can quote what a device sent.
    const alarm = alarmOf(error);
    console.error(`Fehler: ${alarm ? alarmLine(alarm) : describeFailure(error)}`);
  }
  if (error instanceof UsageError) console.error(`\n${USAGE}`);
  process.exitCode = 1;
}
