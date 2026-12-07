import { handleDevice } from '../../../../features/devices/api';
import { alarm } from '../../../../features/devices/endpoints';

export function POST(request: Request) {
  return handleDevice(request, alarm);
}
