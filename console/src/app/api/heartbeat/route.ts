import { handleDevice } from '../../../features/devices/api';
import { heartbeat } from '../../../features/devices/endpoints';

// The RustDesk client calls this without signing in; it has no way to (design, section 7).
export function POST(request: Request) {
  return handleDevice(request, heartbeat);
}
