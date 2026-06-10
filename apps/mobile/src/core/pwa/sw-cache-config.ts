/**
 * Static-asset caching configuration for the custom service worker (src/sw.ts).
 *
 * These values reproduce the previous `generateSW` configuration that lived in
 * vite.config.ts, so the injectManifest migration stays behavior-neutral.
 *
 * NOTE: API responses (/api/*) are intentionally never cached. User data
 * changes frequently and showing stale financial data is worse than showing
 * an error.
 */

export interface StaticCacheRoute {
  /** Workbox cache name (visible in DevTools > Application > Cache Storage). */
  cacheName: string;
  /** Matched by Workbox against the full request URL. */
  urlPattern: RegExp;
  maxEntries: number;
  maxAgeSeconds: number;
}

/** App-shell URL used as the navigation fallback (SPA routing). */
export const NAVIGATE_FALLBACK_URL = 'index.html';

/**
 * Navigations that must hit the network instead of the app shell:
 * API requests and Firebase auth handlers (matched against pathname).
 */
export const NAVIGATION_DENYLIST: RegExp[] = [/^\/api\/.*/, /^\/__\/.*/];

/** Cache-first routes for immutable static assets (images, fonts). */
export const STATIC_CACHE_ROUTES: StaticCacheRoute[] = [
  {
    cacheName: 'image-cache',
    urlPattern: /\.(?:png|jpg|jpeg|svg|gif|webp|ico)$/,
    maxEntries: 50,
    maxAgeSeconds: 60 * 60 * 24 * 30, // 30 days
  },
  {
    cacheName: 'font-cache',
    urlPattern: /\.(?:woff|woff2|ttf|eot)$/,
    maxEntries: 20,
    maxAgeSeconds: 60 * 60 * 24 * 365, // 1 year
  },
];
