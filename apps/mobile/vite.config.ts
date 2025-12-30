/// <reference types="vitest" />

// import legacy from '@vitejs/plugin-legacy'; // Disabled - not needed for mobile apps (always modern WebView)
import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv } from 'vite';
import { visualizer } from 'rollup-plugin-visualizer';
import { VitePWA } from 'vite-plugin-pwa';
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
      throw new Error(
        'VITE_FIREBASE_PROJECT_ID environment variable is required',
      );
    }
    return env.VITE_FIREBASE_PROJECT_ID;
  };

  // Get backend proxy target (supports multi-instance mode with load balancer)
  const getBackendProxyTarget = () => {
    // In multi-instance mode, dev.sh sets this to nginx load balancer
    // Otherwise defaults to direct backend connection
    return env.VITE_BACKEND_PROXY_TARGET || 'http://localhost:3000';
  };

  // Read package.json for version injection
  const packageJson = JSON.parse(
    fs.readFileSync(path.resolve(__dirname, 'package.json'), 'utf-8'),
  );

  return {
    // Inject build-time constants into the JavaScript bundle
    // __APP_VERSION__ is used by VersionUtils.ts for auto-update detection
    define: {
      __APP_VERSION__: JSON.stringify(packageJson.version || '0.0.0'),
    },
    build: {
      // Modern caching strategy: Content-addressed assets with hash in filename
      // This allows long-term caching while ensuring users always get latest code
      rollupOptions: {
        output: {
          // Add hash to asset filenames for cache busting
          entryFileNames: 'assets/[name].[hash].js',
          chunkFileNames: 'assets/[name].[hash].js',
          assetFileNames: 'assets/[name].[hash].[ext]',
          // Manual chunk splitting for optimal loading
          // IMPORTANT: Only split chunks that DON'T depend on each other
          // Modules with circular dependencies MUST be in the same chunk
          manualChunks: (id) => {
            // Skip non-node_modules (app code will be split by dynamic imports)
            if (!id.includes('node_modules')) {
              return;
            }

            // Chart libraries - bundle with the page that imports them (lazy loaded)
            if (
              id.includes('d3-') ||
              id.includes('d3/') ||
              id.includes('/d3.')
            ) {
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

            // Decimal.js - separate chunk (financial calculations)
            if (id.includes('decimal.js')) {
              return 'decimal';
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
            if (
              id.includes('ag-grid-community') ||
              id.includes('ag-grid-react')
            ) {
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
        'd3-axis',
        'd3-hierarchy',
        'd3-interpolate',
        'd3-scale',
        'd3-scale-chromatic',
        'd3-selection',
        'd3-shape',
        'd3-transition',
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
      // Enable HTTPS for localhost (development and e2e modes)
      ...((mode === 'development' || mode === 'e2e') &&
      fs.existsSync(path.resolve(__dirname, 'certs/localhost.key'))
        ? {
            https: {
              key: fs.readFileSync(
                path.resolve(__dirname, 'certs/localhost.key'),
              ),
              cert: fs.readFileSync(
                path.resolve(__dirname, 'certs/localhost.crt'),
              ),
            },
          }
        : {}),
      // Proxy Firebase auth handler and backend API (development and e2e modes)
      proxy:
        mode === 'development' || mode === 'e2e'
          ? {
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
            }
          : undefined,
    },
    // Remove console.log in production (esbuild's built-in feature, very reliable)
    esbuild:
      mode === 'production'
        ? { drop: ['debugger'], pure: ['console.log'] }
        : undefined,
    plugins: [
      react(),
      // legacy(), // Disabled - not needed for mobile apps with modern WebViews
      // PWA support - generates service worker for offline caching and PWA installation
      VitePWA({
        registerType: 'autoUpdate',
        // Use existing manifest.json from public folder
        manifest: false,
        // Include assets for precaching
        includeAssets: ['favicon.ico', 'apple-touch-icon.png', 'logo.png'],
        workbox: {
          // Cache strategies
          runtimeCaching: [
            {
              // Cache API calls with network-first strategy
              urlPattern: /^https:\/\/.*\/api\/.*/i,
              handler: 'NetworkFirst',
              options: {
                cacheName: 'api-cache',
                expiration: {
                  maxEntries: 100,
                  maxAgeSeconds: 60 * 60 * 24, // 24 hours
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              // Cache static assets with cache-first strategy
              urlPattern: /\.(?:png|jpg|jpeg|svg|gif|webp|ico)$/,
              handler: 'CacheFirst',
              options: {
                cacheName: 'image-cache',
                expiration: {
                  maxEntries: 50,
                  maxAgeSeconds: 60 * 60 * 24 * 30, // 30 days
                },
              },
            },
            {
              // Cache fonts with cache-first strategy
              urlPattern: /\.(?:woff|woff2|ttf|eot)$/,
              handler: 'CacheFirst',
              options: {
                cacheName: 'font-cache',
                expiration: {
                  maxEntries: 20,
                  maxAgeSeconds: 60 * 60 * 24 * 365, // 1 year
                },
              },
            },
          ],
          // Skip waiting and claim clients immediately for faster updates
          skipWaiting: true,
          clientsClaim: true,
          // Precache navigations for app shell
          navigateFallback: 'index.html',
          navigateFallbackDenylist: [
            // Don't cache API requests as navigations
            /^\/api\/.*/,
            // Don't cache Firebase auth handlers
            /^\/__\/.*/,
          ],
        },
        devOptions: {
          // Enable PWA in development for testing
          enabled: false,
        },
      }),
      {
        name: 'version-file-generator',
        // Version is read from package.json at build time.
        // Local builds auto-increment; CI builds use the committed version.
        writeBundle() {
          // Generate version.json after build completes
          if (mode === 'production') {
            const packageJson = JSON.parse(
              fs.readFileSync(path.resolve(__dirname, 'package.json'), 'utf-8'),
            );
            const version = {
              version: packageJson.version || '1.0.0',
              buildTime: new Date().toISOString(),
            };

            const versionFilePath = path.resolve(
              __dirname,
              'dist',
              'version.json',
            );
            fs.writeFileSync(versionFilePath, JSON.stringify(version, null, 2));
            console.log(`✅ Generated version.json (v${version.version})`);
          }
        },
      },
      {
        name: 'html-transform',
        transformIndexHtml(html: string) {
          let transformedHtml = html;

          // Replace backend URL placeholder with actual URL
          const backendUrl = getBackendUrl();
          transformedHtml = transformedHtml.replace(
            'BACKEND_URL_PLACEHOLDER',
            backendUrl,
          );

          // Replace Firebase project ID placeholder with actual project ID
          const firebaseProjectId = getFirebaseProjectId();
          transformedHtml = transformedHtml.replace(
            /FIREBASE_PROJECT_ID_PLACEHOLDER/g,
            firebaseProjectId,
          );

          // In production, also remove localhost from connect-src
          if (mode === 'production') {
            transformedHtml = transformedHtml.replace(
              'http://localhost:* ',
              '',
            );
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
        '@my-eb-app/shared': path.resolve(
          __dirname,
          '../../packages/shared/dist',
        ),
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
