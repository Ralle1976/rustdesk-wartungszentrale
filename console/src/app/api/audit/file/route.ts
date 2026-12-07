import { handleDevice } from '../../../../features/devices/api';
import { file } from '../../../../features/devices/endpoints';

export function POST(request: Request) {
  return handleDevice(request, file);
}
