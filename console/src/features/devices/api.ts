import { readAddressTagKey } from '../../lib/addressTag';
import { describeStartupFailure } from '../../lib/failure';
import { readZoneHosts } from '../../lib/zones';
import { fileAnchors } from '../ledger/anchors';
import { RateLimits } from './limit';
import { RETRY_AFTER_SECONDS, createDeviceHandler, jsonError, originResponse, type DeviceDeps, type DeviceEndpoint } from './request';

type Ready = { deps: DeviceDeps; handleDevice: ReturnType<typeof createDeviceHandler> };

// The one place where the device interface gets what belongs to the whole process. Next.js loads every route
// module during the build to read its configuration (dist/export/worker.js, loadComponents), so nothing here
// may read the environment at load time: the set is made at the first call. instrumentation.ts checks the
// variables when the server starts.
let ready: Promise<Ready> | undefined;

const create = async (): Promise<Ready> => {
  const [{ pool }, { prisma }] = await Promise.all([import('../../lib/db'), import('../../lib/prisma')]);
  const deps: DeviceDeps = {
    // One set, so one budget: a second instance of RateLimits would be a second budget.
    limits: new RateLimits(),
    zoneHosts: readZoneHosts(),
    addressTagKey: readAddressTagKey(),
    pool,
    prisma,
    anchors: fileAnchors(),
  };
  return { deps, handleDevice: createDeviceHandler(deps) };
};

// A creation that failed is not kept: the next request tries again, instead of answering from a rejection for as
// long as the process runs.
const once = (): Promise<Ready> => {
  ready ??= create().catch((error: unknown) => {
    ready = undefined;
    throw error;
  });
  return ready;
};

const unavailable = (error: unknown): Response => {
  console.error(`device interface is not ready: ${describeStartupFailure(error)}`);
  return jsonError(503, 'service unavailable', { 'Retry-After': String(RETRY_AFTER_SECONDS) });
};

export async function handleDevice<T>(request: Request, endpoint: DeviceEndpoint<T>): Promise<Response> {
  try {
    return await (await once()).handleDevice(request, endpoint);
  } catch (error) {
    return unavailable(error);
  }
}

export async function handleOrigin(request: Request): Promise<Response> {
  try {
    const { deps } = await once();
    return await originResponse(request, deps);
  } catch (error) {
    return unavailable(error);
  }
}
