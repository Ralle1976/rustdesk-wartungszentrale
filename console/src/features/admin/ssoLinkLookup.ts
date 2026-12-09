import type { Context } from '../auth/context';
import { Refused } from '../auth/route';

// The console context of the two link actions: the models, the chain's pool and the anchors.
export type SsoDb = Pick<Context, 'prisma' | 'pool' | 'anchors'>;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// The person and the link, which must belong to that person. A link of someone else is treated like an unknown one:
// the caller learns nothing about other persons' links.
export async function readSsoLink(ctx: SsoDb, args: { personId: string; linkId: string }) {
  if (!UUID_RE.test(args.personId)) throw new Refused('Ungültige Benutzer-Kennung.');
  if (!UUID_RE.test(args.linkId)) throw new Refused('Ungültige Verknüpfungs-Kennung.');
  const person = await ctx.prisma.person.findUnique({ where: { id: args.personId } });
  if (!person) throw new Refused('Dieser Benutzer wurde nicht gefunden.', 404);
  const link = await ctx.prisma.sso_identity.findFirst({ where: { id: args.linkId, person_id: person.id } });
  if (!link) throw new Refused('Diese Domänen-Verknüpfung gehört nicht zu diesem Benutzer.', 404);
  return { person, link };
}
