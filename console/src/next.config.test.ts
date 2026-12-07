import { describe, expect, it } from 'vitest';
import nextConfig from '../next.config';

describe('next.config', () => {
  it('nextConfig_namesNoFrameworkInTheHeaders', () => {
    // X-Powered-By tells every visitor which framework and version serve the console.
    expect(nextConfig.poweredByHeader).toBe(false);
  });
});
