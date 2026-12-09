import { randomUUID } from 'node:crypto';
import type { Context } from '../auth/context';
import { isValidRole, type AnyRole } from '../auth/keyrule';
import { Refused } from '../auth/route';
import { WORD_MS, hashSecret, newWord } from '../auth/secrets';
import type { SignedIn } from '../auth/sessions';
import { appendLedger } from '../ledger/ledger';
import { actorOf, brief, carrierOf } from '../persons/entry';
import { describeFailure } from '../../lib/failure';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function cleanUserName(name: string): string {
  const trimmed = name.trim();
  if (trimmed === '' || Array.from(trimmed).length > 100 || /\p{Cc}/u.test(trimmed)) {
    throw new Refused('Der Name muss 1 bis 100 Zeichen enthalten und darf keine Steuerzeichen führen.');
  }
  return trimmed;
}

export async function inviteEnterpriseUser(
  ctx: Pick<Context, 'prisma' | 'pool' | 'anchors'>,
  me: SignedIn,
  args: { name: string; role: string },
  now: Date = new Date(),
): Promise<{ ledgerSeq: string; person: { id: string; name: string; role: AnyRole; state: 'invited' }; word: string; expiresAt: string }> {
  const name = cleanUserName(args.name);
  const role = args.role.trim();
  if (role === 'owner' || !isValidRole(role)) {
    throw new Refused('Erlaubte Rollen für Einladungen: admin, technician, auditor oder observer (nicht owner).');
  }

  const existing = await ctx.prisma.person.findUnique({ where: { name }, select: { id: true } });
  if (existing) {
    throw new Refused(`Ein Benutzer mit dem Namen „${name}“ existiert bereits.`, 409);
  }

  const id = randomUUID();
  const carrier = carrierOf(me);
  const entry = await appendLedger(
    ctx.pool,
    {
      kind: 'ADMIN',
      payload: {
        type: 'person_add',
        person: { id, name, role },
        ...actorOf(carrier),
      },
    },
    ctx.anchors,
  );

  const word = newWord();
  const expiresAt = new Date(now.getTime() + WORD_MS);

  try {
    await ctx.prisma.$transaction([
      ctx.prisma.person.create({ data: { id, name, role, state: 'invited', created_at: now } }),
      ctx.prisma.invitation.create({
        data: { kind: 'invite', person_id: id, word_hash: hashSecret(word), created_at: now, expires_at: expiresAt },
      }),
    ]);
  } catch (error) {
    throw new Refused(`Benutzer konnte nicht gespeichert werden (${describeFailure(error)}).`);
  }

  return {
    ledgerSeq: entry.seq.toString(),
    person: { id, name, role, state: 'invited' },
    word,
    expiresAt: expiresAt.toISOString(),
  };
}

export async function changeUserRole(
  ctx: Pick<Context, 'prisma' | 'pool' | 'anchors'>,
  me: SignedIn,
  args: { personId: string; role: string },
): Promise<{ ledgerSeq: string; personId: string; role: AnyRole }> {
  if (!UUID_RE.test(args.personId)) throw new Refused('Ungültige Benutzer-Kennung.');
  const targetRole = args.role.trim();
  if (targetRole === 'owner' || !isValidRole(targetRole)) {
    throw new Refused('Die Rolle "owner" kann nicht vergeben werden. Erlaubt: admin, technician, auditor, observer.');
  }

  const person = await ctx.prisma.person.findUnique({ where: { id: args.personId } });
  if (!person) throw new Refused('Dieser Benutzer wurde nicht gefunden.', 404);
  if (person.role === 'owner') {
    throw new Refused('Die Rolle des Eigentümers kann nicht geändert werden.', 403);
  }
  if (person.id === me.personId) {
    throw new Refused('Die eigene Rolle kann nicht über diese Aktion geändert werden.', 403);
  }
  if (person.role === targetRole) {
    throw new Refused(`„${person.name}“ hat bereits diese Rolle.`);
  }

  const carrier = carrierOf(me);
  const entry = await appendLedger(
    ctx.pool,
    {
      kind: 'ADMIN',
      payload: {
        type: 'person_role_change',
        person: brief(person),
        previous_role: person.role,
        new_role: targetRole,
        ...actorOf(carrier),
      },
    },
    ctx.anchors,
  );

  await ctx.prisma.person.update({
    where: { id: person.id },
    data: { role: targetRole },
  });

  return { ledgerSeq: entry.seq.toString(), personId: person.id, role: targetRole };
}
