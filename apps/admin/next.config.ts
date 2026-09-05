import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  // google-gax/grpc under Secret Manager must load from node_modules at
  // runtime, not be bundled by Turbopack (slice plan, dependency table).
  serverExternalPackages: ['@google-cloud/secret-manager'],
  // `Link href` and `redirect()` targets are checked against the route tree.
  typedRoutes: true,
  // Next 16.3 writes an AGENTS.md and CLAUDE.md into the app on `next dev`;
  // this repository's agent rules live at the root (AGENTS.md), and stray
  // generated files under apps/admin would be untracked artifacts (B.2).
  agentRules: false,
};

export default nextConfig;
