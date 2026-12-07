import { handleDevice } from '../../../../features/devices/api';
import { connection } from '../../../../features/devices/endpoints';

export function POST(request: Request) {
  return handleDevice(request, connection);
}
