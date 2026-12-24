import { requireFresh, requireSignedIn } from '../../../../features/auth/guard';
import { Refused, handle, readJson, textField } from '../../../../features/auth/route';
import {
  buildGroupTree,
  createDeviceGroup,
  deleteDeviceGroup,
  listDeviceGroups,
  renameDeviceGroup,
} from '../../../../features/admin/groups';

export const dynamic = 'force-dynamic';

export function GET(request: Request): Promise<Response> {
  return handle(request, async (ctx) => {
    await requireSignedIn(ctx);
    const url = new URL(request.url);
    const tenantId = url.searchParams.get('tenantId') ?? undefined;
    const flat = await listDeviceGroups(ctx, tenantId);
    const tree = buildGroupTree(flat);
    return Response.json({ groups: tree, flat }, { headers: { 'cache-control': 'no-store' } });
  });
}

export function POST(request: Request): Promise<Response> {
  return handle(request, async (ctx) => {
    const me = await requireFresh(ctx);
    const body = await readJson(request);
    const action = textField(body, 'action', 32);

    if (action === 'create') {
      const tenantId = textField(body, 'tenantId', 64);
      const name = typeof body.name === 'string' ? body.name : '';
      const parentId = typeof body.parentId === 'string' ? body.parentId : null;
      const result = await createDeviceGroup(ctx, me, { tenantId, name, parentId });
      return Response.json({ ok: true, ...result }, { status: 201 });
    }

    throw new Refused('Unbekannte Gruppen-Aktion.');
  });
}

export function PATCH(request: Request): Promise<Response> {
  return handle(request, async (ctx) => {
    const me = await requireFresh(ctx);
    const body = await readJson(request);
    const action = textField(body, 'action', 32);

    if (action === 'rename') {
      const groupId = textField(body, 'groupId', 64);
      const name = typeof body.name === 'string' ? body.name : '';
      const result = await renameDeviceGroup(ctx, me, { groupId, name });
      return Response.json({ ok: true, ...result });
    }

    throw new Refused('Unbekannte Gruppen-Aktion.');
  });
}

export function DELETE(request: Request): Promise<Response> {
  return handle(request, async (ctx) => {
    const me = await requireFresh(ctx);
    const { searchParams } = new URL(request.url);
    const groupId = searchParams.get('groupId');
    if (!groupId) {
      throw new Refused('Die Gruppen-Kennung fehlt.');
    }
    const result = await deleteDeviceGroup(ctx, me, { groupId });
    return Response.json({ ok: true, ...result });
  });
}
