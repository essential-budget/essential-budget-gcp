/// <reference types="vitest" />

// import legacy from '@vitejs/plugin-legacy'; // Disabled - not needed for mobile apps (always modern WebView)
import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv } from 'vite';
import path from 'path';
import fs from 'fs';

// https://vitejs.dev/config/
export default defineConfig(({ mode }) => {
  // Load env file based on `mode` in the current working directory.
  // Set the third parameter to '' to load all env regardless of the `VITE_` prefix.
  const env = loadEnv(mode, process.cwd(), '');

  // Use environment variable for backend URL (same as the app uses)
  const getBackendUrl = () => {
    // VITE_BACKEND_URL is required, but empty string is valid for local dev with proxy
    if (env.VITE_BACKEND_URL === undefined) {
      throw new Error('VITE_BACKEND_URL environment variable is required');
    }
    // Empty string means use Vite proxy (same origin for local dev)
    return env.VITE_BACKEND_URL || '';
  };

  // Use environment variable for Firebase project ID
  const getFirebaseProjectId = () => {
    // VITE_FIREBASE_PROJECT_ID is required - no fallbacks
    if (!env.VITE_FIREBASE_PROJECT_ID) {
      throw new Error('VITE_FIREBASE_PROJECT_ID environment variable is required');
    }
    return env.VITE_FIREBASE_PROJECT_ID;
  };

  // Get backend proxy target (supports multi-instance mode with load balancer)
  const getBackendProxyTarget = () => {
    // In multi-instance mode, dev.sh sets this to nginx load balancer
    // Otherwise defaults to direct backend connection
    return env.VITE_BACKEND_PROXY_TARGET || 'http://localhost:3000';
  };

  return {
    optimizeDeps: {
      // Exclude D3 modules from pre-bundling to avoid hanging during build
      // D3 modules are already ES modules and don't need optimization
      exclude: [
        'd3-selection',
        'd3-hierarchy',
        'd3-shape',
        'd3-scale',
        'd3-interpolate',
        'd3-scale-chromatic',
      ],
    },
    server: {
      port: 4000,
      strictPort: true, // Fail if port is already in use instead of auto-incrementing
      // Enable HTTPS for localhost to support Firebase redirect auth (development only)
      ...(mode === 'development' && fs.existsSync(path.resolve(__dirname, 'certs/localhost.key')) ? {
        https: {
          key: fs.readFileSync(path.resolve(__dirname, 'certs/localhost.key')),
          cert: fs.readFileSync(path.resolve(__dirname, 'certs/localhost.crt')),
        }
      } : {}),
      // Proxy Firebase auth handler to firebaseapp.com
      proxy: mode === 'development' ? {
        '/__/auth': {
          target: `https://${getFirebaseProjectId()}.firebaseapp.com`,
          changeOrigin: true,
          secure: false,
        },
        // Proxy backend API to avoid mixed content issues (HTTPS → HTTP)
        // In multi-instance mode, this proxies to nginx load balancer
        '/api': {
          target: getBackendProxyTarget(),
          changeOrigin: true,
          secure: false,
        },
      } : undefined,
    },
    plugins: [
      react(),
      // legacy(), // Disabled - not needed for mobile apps with modern WebViews
      {
        name: 'html-transform',
        transformIndexHtml(html: string) {
          let transformedHtml = html;

          // Replace backend URL placeholder with actual URL
          const backendUrl = getBackendUrl();
          transformedHtml = transformedHtml.replace('BACKEND_URL_PLACEHOLDER', backendUrl);

          // Replace Firebase project ID placeholder with actual project ID
          const firebaseProjectId = getFirebaseProjectId();
          transformedHtml = transformedHtml.replace(/FIREBASE_PROJECT_ID_PLACEHOLDER/g, firebaseProjectId);

          // In production, also remove localhost from connect-src
          if (mode === 'production') {
            transformedHtml = transformedHtml.replace('http://localhost:* ', '');
          }

          return transformedHtml;
        },
      },
    ],
  test: {
    globals: true,
    environment: 'jsdom',
    setupFiles: './src/setupTests.ts',
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
      '@my-eb-app/shared': path.resolve(__dirname, '../../packages/shared/dist'),
    },
  },
  css: {
    preprocessorOptions: {
      scss: {
        logger: {
          warn: () => {},
        },
      },
    },
  },
  };
});
