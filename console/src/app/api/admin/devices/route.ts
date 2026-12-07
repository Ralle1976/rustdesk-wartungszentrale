import { requireFresh, requireSignedIn } from '../../../../features/auth/guard';
import { Refused, handle, readJson, textField } from '../../../../features/auth/route';
import {
  assignDeviceTenant,
  createCustomerTenant,
  listAdminDevices,
  updateDeviceState,
} from '../../../../features/admin/devices';

export const dynamic = 'force-dynamic';

export function GET(request: Request): Promise<Response> {
  return handle(request, async (ctx) => {
    await requireSignedIn(ctx);
    const data = await listAdminDevices(ctx);
    return Response.json(data, { headers: { 'cache-control': 'no-store' } });
  });
}

export function POST(request: Request): Promise<Response> {
  return handle(request, async (ctx) => {
    const me = await requireFresh(ctx);
    const body = await readJson(request);
    const action = textField(body, 'action', 32);

    if (action === 'assign') {
      const deviceId = textField(body, 'deviceId', 64);
      const tenantId = textField(body, 'tenantId', 64);
      const result = await assignDeviceTenant(ctx, me, { deviceId, tenantId });
      return Response.json({ ok: true, ...result });
    }

    if (action === 'set_state') {
      const deviceId = textField(body, 'deviceId', 64);
      const state = textField(body, 'state', 16);
      if (state !== 'active' && state !== 'disabled') {
        throw new Refused('Zustand muss "active" oder "disabled" sein.');
      }
      const result = await updateDeviceState(ctx, me, { deviceId, state });
      return Response.json({ ok: true, ...result });
    }

    if (action === 'create_tenant') {
      const name = textField(body, 'name', 200);
      const contractStatus = typeof body.contractStatus === 'string' ? body.contractStatus : 'active';
      const result = await createCustomerTenant(ctx, me, { name, contractStatus });
      return Response.json({ ok: true, ...result }, { status: 201 });
    }

    throw new Refused('Unbekannte Geräte-Aktion.');
  });
}
