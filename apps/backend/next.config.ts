import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  // Remove outputFileTracingRoot for Firebase deployment
  // This ensures the standalone output has the correct structure
};

export default nextConfig;
