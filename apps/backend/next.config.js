const path = require('path');

/** @type {import('next').NextConfig} */
const nextConfig = {
  output: 'standalone',
  outputFileTracingRoot: path.join(__dirname, '../../'),

  // Optimize for serverless environments
  outputFileTracingIncludes: {
    '/api/*': ['./node_modules/**/*'],
  },

  // Headers configuration (CORS is handled by middleware, not here)
  async headers() {
    return [
      {
        // Health check endpoint
        source: '/health',
        headers: [
          { key: 'Cache-Control', value: 'no-cache, no-store, must-revalidate' },
        ],
      },
    ];
  },

  // Webpack configuration optimizations for Cloud Run
  webpack: (config, { isServer }) => {
    if (isServer) {
      // Externalize Firebase Admin SDK to reduce bundle size
      config.externals = config.externals || [];
      config.externals.push('firebase-admin');
    }
    return config;
  },
};

module.exports = nextConfig;