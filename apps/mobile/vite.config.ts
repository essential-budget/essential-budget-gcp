/// <reference types="vitest" />

// import legacy from '@vitejs/plugin-legacy'; // Disabled - not needed for mobile apps (always modern WebView)
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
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
    build: {
      rollupOptions: {
        output: {
          // Manual chunk splitting for optimal loading
          manualChunks: (id) => {
            // Chart libraries should be bundled with charts-pages, not split separately
            // Skip them in this vendor splitting so they get bundled with the code that imports them

            // Vendor libraries in separate chunks
            if (id.includes('node_modules')) {
              // Skip chart libraries - they'll be bundled with charts-pages when lazy loaded
              if (id.includes('d3-') || id.includes('d3/') || id.includes('/d3.') || id.includes('recharts')) {
                // Return nothing to let Vite bundle them with the importing module (charts-pages)
                return;
              }
              // Firebase and Google APIs
              if (id.includes('firebase') || id.includes('@firebase')) {
                return 'firebase';
              }
              // Ionic framework - split into smaller chunks for better parallel loading
              if (id.includes('@ionic')) {
                // Ionic React bindings and hooks (smaller, loads first)
                if (id.includes('@ionic/react') && !id.includes('@ionic/react-router')) {
                  return 'ionic-react';
                }
                // Ionic Router (separate since not all pages need it immediately)
                if (id.includes('@ionic/react-router')) {
                  return 'ionic-router';
                }
                // Ionic Core components (the bulk of the framework)
                return 'ionic-core';
              }
              // React and core dependencies
              if (id.includes('react') || id.includes('react-dom') || id.includes('react-router')) {
                return 'react';
              }
              // Capacitor plugins
              if (id.includes('@capacitor')) {
                return 'capacitor';
              }
              // AG Grid (large data grid library)
              if (id.includes('ag-grid')) {
                return 'ag-grid';
              }
              // ExcelJS (large Excel library)
              if (id.includes('exceljs')) {
                return 'excel';
              }
              // FullCalendar
              if (id.includes('@fullcalendar')) {
                return 'calendar';
              }
              // DnD Kit
              if (id.includes('@dnd-kit')) {
                return 'dnd';
              }
              // Floating UI
              if (id.includes('@floating-ui')) {
                return 'floating-ui';
              }
              // Icons
              if (id.includes('lucide') || id.includes('ionicons')) {
                return 'icons';
              }
              // Date utilities
              if (id.includes('date-fns')) {
                return 'date-utils';
              }
              // RxJS
              if (id.includes('rxjs')) {
                return 'rxjs';
              }
              // Zod validation
              if (id.includes('zod')) {
                return 'zod';
              }
              // Other vendor code
              return 'vendor';
            }
            // Analytics in separate chunk (lazy loaded with chart libraries)
            // Includes: charts pages, future reports, and analytics features
            if (
              id.includes('src/features/budget-tracker/charts') ||
              id.includes('src/features/budget-tracker/analytics') ||
              id.includes('src/features/budget-tracker/reports')
            ) {
              return 'analytics';
            }
          },
        },
      },
    },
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
      // PWA plugin for service worker and auto-update
      VitePWA({
        registerType: 'autoUpdate', // Automatically update when new version is available
        workbox: {
          // Cache all assets
          globPatterns: ['**/*.{js,css,html,ico,png,svg,json,woff,woff2}'],
          // Keep default 2 MB limit - chunks should be under this for optimal PWA performance
          // maximumFileSizeToCacheInBytes: 2 * 1024 * 1024, // 2 MB (default)
          // Clean old caches
          cleanupOutdatedCaches: true,
          // Runtime caching for API calls
          runtimeCaching: [
            {
              urlPattern: /^https:\/\/.*\.firebaseapp\.com\/.*/i,
              handler: 'NetworkFirst',
              options: {
                cacheName: 'firebase-cache',
                expiration: {
                  maxEntries: 50,
                  maxAgeSeconds: 60 * 60 * 24 * 7, // 7 days
                },
              },
            },
            {
              urlPattern: /^https:\/\/.*\.googleapis\.com\/.*/i,
              handler: 'StaleWhileRevalidate',
              options: {
                cacheName: 'google-apis-cache',
                expiration: {
                  maxEntries: 50,
                  maxAgeSeconds: 60 * 60 * 24 * 7, // 7 days
                },
              },
            },
          ],
        },
        manifest: {
          name: 'Essential Budget',
          short_name: 'Essential Budget',
          description: 'The easiest way to manage your budget',
          theme_color: '#ffffff',
          background_color: '#ffffff',
          display: 'standalone',
          orientation: 'any',
          icons: [
            {
              src: '/favicon-32x32.png',
              type: 'image/png',
              sizes: '32x32',
            },
            {
              src: '/apple-touch-icon.png',
              type: 'image/png',
              sizes: '180x180',
            },
            {
              src: '/android-chrome-192x192.png',
              type: 'image/png',
              sizes: '192x192',
            },
            {
              src: '/android-chrome-512x512.png',
              type: 'image/png',
              sizes: '512x512',
            },
            {
              src: '/maskable-icon-192x192.png',
              type: 'image/png',
              sizes: '192x192',
              purpose: 'maskable',
            },
            {
              src: '/maskable-icon-512x512.png',
              type: 'image/png',
              sizes: '512x512',
              purpose: 'maskable',
            },
          ],
        },
        // Disable service worker in Capacitor native apps (they don't support it)
        injectRegister: mode === 'production' ? 'auto' : null,
        devOptions: {
          enabled: false, // Don't enable PWA in development
        },
      }),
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
