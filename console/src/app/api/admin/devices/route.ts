import { requireFresh, requireSignedIn } from '../../../../features/auth/guard';
import { Refused, handle, readJson, textField } from '../../../../features/auth/route';
import {
  assignDeviceTenant,
  createCustomerTenant,
  listAdminDevices,
  updateDeviceState,
} from '../../../../features/admin/devices';
import { BATCH_MAX, assignDeviceBatch } from '../../../../features/admin/deviceBatch';
import { unassignDeviceTenant } from '../../../../features/admin/deviceUnassign';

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

    if (action === 'unassign') {
      const deviceId = textField(body, 'deviceId', 64);
      const result = await unassignDeviceTenant(ctx, me, { deviceId });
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

    if (action === 'assign_batch') {
      // The list of the names is validated before any device is touched: 1 to 100 entries, then the service
      // sorts invalid names and repetitions out on its own (wave 6, §3.1.2).
      const tenantId = textField(body, 'tenantId', 64);
      const deviceIds = body.deviceIds;
      if (!Array.isArray(deviceIds) || deviceIds.length === 0 || deviceIds.length > BATCH_MAX) {
        throw new Refused('Die Liste der Geräte muss 1 bis 100 Geräte-Kennungen enthalten.');
      }
      const outcome = await assignDeviceBatch(ctx, me, { tenantId, deviceIds });
      return Response.json(outcome, { headers: { 'cache-control': 'no-store' } });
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
