import { handleDevice } from '../../../features/devices/api';
import { inventory } from '../../../features/devices/endpoints';

export function POST(request: Request) {
  return handleDevice(request, inventory);
}
