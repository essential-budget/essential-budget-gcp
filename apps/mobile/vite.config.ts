/// <reference types="vitest" />

// import legacy from '@vitejs/plugin-legacy'; // Disabled - not needed for mobile apps (always modern WebView)
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { defineConfig, loadEnv } from 'vite';
import { visualizer } from 'rollup-plugin-visualizer';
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
          // IMPORTANT: Only split chunks that DON'T depend on each other
          // Modules with circular dependencies MUST be in the same chunk
          manualChunks: (id) => {
            // Skip non-node_modules (app code will be split by dynamic imports)
            if (!id.includes('node_modules')) {
              return;
            }

            // Chart libraries - bundle with the page that imports them (lazy loaded)
            if (id.includes('d3-') || id.includes('d3/') || id.includes('/d3.') || id.includes('recharts')) {
              return; // Let Vite bundle with analytics chunk
            }

            // ExcelJS (large, lazy loaded with export feature)
            if (id.includes('exceljs')) {
              return 'excel';
            }

            // FullCalendar (large, lazy loaded with planner)
            if (id.includes('@fullcalendar')) {
              return 'calendar';
            }

            // Firebase - separate chunk (used throughout app but not critical path)
            if (id.includes('firebase') || id.includes('@firebase')) {
              return 'firebase';
            }

            // Capacitor - separate chunk (native bridge)
            if (id.includes('@capacitor')) {
              return 'capacitor';
            }

            // Date utilities - separate chunk (used in many places)
            if (id.includes('date-fns')) {
              return 'date-utils';
            }

            // RxJS - separate chunk (state management)
            if (id.includes('rxjs')) {
              return 'rxjs';
            }

            // Zod - separate chunk (validation)
            if (id.includes('zod')) {
              return 'zod';
            }

            // DnD Kit - separate chunk (drag and drop)
            if (id.includes('@dnd-kit')) {
              return 'dnd';
            }

            // Floating UI - separate chunk (tooltips/popovers)
            if (id.includes('@floating-ui')) {
              return 'floating-ui';
            }

            // Lucide icons - separate chunk (only imported icons are bundled via tree-shaking)
            if (id.includes('lucide-react') || id.includes('lucide/')) {
              return 'icons';
            }

            // AG Grid - separate chunk (grid library)
            if (id.includes('ag-grid-community') || id.includes('ag-grid-react')) {
              return 'ag-grid';
            }

            // Everything else goes to vendor chunk
            // This includes: React, Ionic, Router, and other dependencies
            // These MUST stay together because they have circular dependencies
            return 'vendor';
          },
        },
      },
    },
    optimizeDeps: {
      // Exclude modules from pre-bundling to avoid overhead during dev
      // These are either already ESM, large and rarely used, or dynamically imported
      exclude: [
        // D3 modules - already ES modules, don't need optimization
        'd3-selection',
        'd3-hierarchy',
        'd3-shape',
        'd3-scale',
        'd3-interpolate',
        'd3-scale-chromatic',
        // ExcelJS - large (940 kB) and dynamically imported, skip pre-bundling
        'exceljs',
        // FullCalendar - large (209 kB) and lazy-loaded via PlannerPage, skip pre-bundling
        '@fullcalendar/core',
        '@fullcalendar/react',
        '@fullcalendar/daygrid',
        '@fullcalendar/interaction',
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
      // PWA plugin - DISABLED to avoid service worker cache issues
      // Service workers cause deployment problems where users don't get latest code
      // Modern browsers cache resources efficiently without service workers
      VitePWA({
        registerType: 'autoUpdate',
        disable: true, // Disable service worker completely
        workbox: {
          // Cache all assets
          globPatterns: ['**/*.{js,css,html,ico,png,svg,json,woff,woff2}'],
          // Keep default 2 MB limit - chunks should be under this for optimal PWA performance
          // maximumFileSizeToCacheInBytes: 2 * 1024 * 1024, // 2 MB (default)
          // Clean old caches
          cleanupOutdatedCaches: true,
          // Exclude Firebase auth URLs from service worker
          navigateFallbackDenylist: [/^\/__\/auth\/.*/],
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
      // Bundle analyzer - generates stats.html after build
      visualizer({
        filename: 'dist/stats.html',
        open: false,
        gzipSize: true,
        brotliSize: false,
      }),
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
