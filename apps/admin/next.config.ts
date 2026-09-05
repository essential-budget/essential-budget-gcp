import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  // google-gax/grpc under Secret Manager must load from node_modules at
  // runtime, not be bundled by Turbopack (slice plan, dependency table).
  serverExternalPackages: ['@google-cloud/secret-manager'],
  // `Link href` and `redirect()` targets are checked against the route tree.
  typedRoutes: true,
};

export default nextConfig;
