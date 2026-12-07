import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  output: 'standalone',
  // X-Powered-By would name the framework and its version in every answer.
  poweredByHeader: false,
};

export default nextConfig;
