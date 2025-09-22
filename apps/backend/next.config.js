const path = require('path');

/** @type {import('next').NextConfig} */
const nextConfig = {
  output: 'standalone',
  outputFileTracingRoot: path.join(__dirname, '../../'),

  // Configure for Cloud Run deployment
  experimental: {
    // Optimize for serverless environments
    outputFileTracingIncludes: {
      '/api/*': ['./node_modules/**/*'],
    },
  },

  // Environment-aware CORS configuration
  async headers() {
    const isDevelopment = process.env.NODE_ENV !== 'production';
    const allowedOrigin = isDevelopment
      ? 'http://localhost:4000'
      : process.env.FRONTEND_URL || 'https://your-firebase-app.web.app';

    return [
      {
        // Apply to all API routes
        source: '/api/:path*',
        headers: [
          { key: 'Access-Control-Allow-Credentials', value: 'true' },
          { key: 'Access-Control-Allow-Origin', value: allowedOrigin },
          { key: 'Access-Control-Allow-Methods', value: 'GET,DELETE,PATCH,POST,PUT,OPTIONS' },
          { key: 'Access-Control-Allow-Headers', value: 'X-CSRF-Token, X-Requested-With, Accept, Accept-Version, Content-Length, Content-MD5, Content-Type, Date, X-Api-Version, Authorization' },
        ],
      },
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