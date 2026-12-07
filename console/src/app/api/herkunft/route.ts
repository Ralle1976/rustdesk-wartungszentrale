import { handleOrigin } from '../../../features/devices/api';

// Not a route of the client: during a rollout it shows which address and which zone the console see (task 8b).
export function GET(request: Request) {
  return handleOrigin(request);
}
