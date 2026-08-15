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
            // Rollup virtual modules (\0-prefixed, e.g. the CommonJS interop
            // helpers) must be pinned: they don't contain node_modules, so
            // they fell through this function and Rollup colocated them in
            // the excel chunk, which made 17 chunks statically import 940 KB
            // of ExcelJS on the boot path (finding F-H1).
            if (id.startsWith('\0')) {
              // exceljs's own virtual proxies stay with the excel chunk so
              // no other chunk grows a static edge into it; the shared
              // helpers go to vendor.
              return id.includes('exceljs') ? 'excel' : 'vendor';
            }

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

            // Lucide icons: explicitly exempt from the vendor catch-all so
            // Rollup splits them naturally. The curated BudgetingIconMap
            // (92 icons, eager) and the full generated map (~1,600 icons,
            // lazy via lazyLucideIconMap) must land in different chunks;
            // any single named chunk (or the vendor catch-all) merges both
            // and drags all 716 KB back onto the boot path (finding F-H3).
            if (id.includes('lucide-react') || id.includes('lucide/')) {
              return;
            }

            // Barcode decoder: exempt from the vendor catch-all so Rollup
            // keeps it in the dynamic-import chunk that reaches it
            // (loadWasmBarcodeDecoder). Named here, it would join vendor,
            // which the boot path imports statically, and a user who never
            // scans a package would download the zxing glue on every load
            // (R8). The 1 MB .wasm rides along as an emitted asset, fetched
            // by the first decode.
            if (id.includes('barcode-detector') || id.includes('zxing-wasm')) {
              return;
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
      headers: {
        // Allow popup windows to be accessed by opener (needed for Firebase Auth popup flow)
        // Without this, Chrome blocks window.closed checks and logs COOP errors
        'Cross-Origin-Opener-Policy': 'same-origin-allow-popups',
      },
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
        ? {
            drop: ['debugger'],
            // console.debug/info are per-event hot-path noise (C-L2:
            // optimistic-tracking, SSE heartbeats); warn/error stay.
            pure: ['console.log', 'console.debug', 'console.info'],
          }
        : undefined,
    plugins: [
      react(),
      // legacy(), // Disabled - not needed for mobile apps with modern WebViews
      // PWA support - builds the custom service worker (src/sw.ts) for
      // offline caching and PWA installation. Caching strategies, the
      // navigation fallback, and skipWaiting/clientsClaim now live in
      // src/sw.ts + src/core/pwa/sw-cache-config.ts (injectManifest mode).
      VitePWA({
        registerType: 'autoUpdate',
        // Use existing manifest.json from public folder
        manifest: false,
        // Include assets for precaching
        includeAssets: ['favicon.ico', 'apple-touch-icon.png', 'logo.png'],
        strategies: 'injectManifest',
        srcDir: 'src',
        filename: 'sw.ts',
        injectManifest: {
          // Explicitly pin workbox-build's default so the precache manifest
          // matches what generateSW produced before the migration.
          globPatterns: ['**/*.{js,css,html}'],
          // Defense in depth: the analyzer report now lands outside dist,
          // but never precache it even if that regresses (F-H4).
          globIgnores: ['stats.html'],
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

          // Replace backend URL placeholder with actual URL (global: it
          // appears in both the CSP connect-src and the preconnect hint)
          const backendUrl = getBackendUrl();
          transformedHtml = transformedHtml.replace(
            /BACKEND_URL_PLACEHOLDER/g,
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
      // Bundle analyzer report. Written OUTSIDE dist: it weighed 2 MB, was
      // deployed to production, and was the single largest service worker
      // precache entry (finding F-H4).
      visualizer({
        filename: 'reports/stats.html',
        open: false,
        gzipSize: true,
        brotliSize: false,
      }),
    ],
    test: {
      globals: true,
      environment: 'jsdom',
      setupFiles: './src/setupTests.ts',
      // Vitest's default scan can reach sibling git worktrees checked out under
      // .claude/worktrees (each a full repo copy with duplicate test files),
      // which pollutes the run with cross-checkout state. Keep the meaningful
      // defaults and add .claude so worktrees are never scanned.
      exclude: [
        '**/node_modules/**',
        '**/dist/**',
        '**/cypress/**',
        '**/.{idea,git,cache,output,temp}/**',
        '**/.claude/**',
      ],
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
