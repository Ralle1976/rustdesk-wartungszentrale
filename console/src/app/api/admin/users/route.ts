import { requireFresh, requireSignedIn } from '../../../../features/auth/guard';
import { Refused, handle, readJson, textField } from '../../../../features/auth/route';
import { listAdminUsers } from '../../../../features/admin/users';
import { changeUserRole, inviteEnterpriseUser } from '../../../../features/admin/userActions';
import { changeUserState, resetUserPasskeys } from '../../../../features/admin/userState';
import { restoreSsoLink, revokeSsoLink } from '../../../../features/admin/ssoActions';

export const dynamic = 'force-dynamic';

export function GET(request: Request): Promise<Response> {
  return handle(request, async (ctx) => {
    await requireSignedIn(ctx);
    const data = await listAdminUsers(ctx);
    return Response.json(data, { headers: { 'cache-control': 'no-store' } });
  });
}

export function POST(request: Request): Promise<Response> {
  return handle(request, async (ctx) => {
    const me = await requireFresh(ctx);
    const body = await readJson(request);
    const action = textField(body, 'action', 32);

    if (action === 'invite') {
      const name = textField(body, 'name', 100);
      const role = textField(body, 'role', 20);
      const result = await inviteEnterpriseUser(ctx, me, { name, role });
      return Response.json({ ok: true, ...result }, { status: 201 });
    }

    if (action === 'set_role') {
      const personId = textField(body, 'personId', 64);
      const role = textField(body, 'role', 20);
      const result = await changeUserRole(ctx, me, { personId, role });
      return Response.json({ ok: true, ...result });
    }

    if (action === 'set_state') {
      const personId = textField(body, 'personId', 64);
      const state = textField(body, 'state', 16);
      if (state !== 'active' && state !== 'disabled') {
        throw new Refused('Zustand muss "active" oder "disabled" sein.');
      }
      const result = await changeUserState(ctx, me, { personId, state });
      return Response.json({ ok: true, ...result });
    }

    if (action === 'reset_passkey') {
      const personId = textField(body, 'personId', 64);
      const result = await resetUserPasskeys(ctx, me, { personId });
      return Response.json({ ok: true, ...result });
    }

    if (action === 'revoke_sso') {
      const personId = textField(body, 'personId', 64);
      const linkId = textField(body, 'linkId', 64);
      const result = await revokeSsoLink(ctx, me, { personId, linkId });
      return Response.json({ ok: true, ...result });
    }

    if (action === 'restore_sso') {
      const personId = textField(body, 'personId', 64);
      const linkId = textField(body, 'linkId', 64);
      const result = await restoreSsoLink(ctx, me, { personId, linkId });
      return Response.json({ ok: true, ...result });
    }

    throw new Refused('Unbekannte Benutzer-Aktion.');
  });
}
