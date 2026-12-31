import { requireFresh, requireSignedIn } from '../../../../features/auth/guard';
import { Refused, handle, readJson, textField } from '../../../../features/auth/route';
import {
  assignDeviceTenant,
  createCustomerTenant,
  listAdminDevices,
  updateDeviceState,
} from '../../../../features/admin/devices';
import { updateDeviceMeta } from '../../../../features/admin/deviceMeta';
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

export function PATCH(request: Request): Promise<Response> {
  return handle(request, async (ctx) => {
    const me = await requireFresh(ctx);
    const body = await readJson(request);
    const action = textField(body, 'action', 32);

    if (action === 'meta') {
      const deviceId = textField(body, 'deviceId', 64);
      const alias = body.alias === undefined || body.alias === null ? undefined : String(body.alias);
      const notes = body.notes === undefined || body.notes === null ? undefined : String(body.notes);
      // A group that is null is taken off the device; a group that is not named at all stays as it is.
      const groupId = body.groupId === undefined ? undefined : body.groupId === null ? null : String(body.groupId);
      const result = await updateDeviceMeta(ctx, me, { deviceId, alias, notes, groupId });
      return Response.json({ ok: true, ...result });
    }

    throw new Refused('Unbekannte Geräte-Aktion.');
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
