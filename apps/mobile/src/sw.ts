/// <reference lib="webworker" />
/* global ServiceWorkerGlobalScope */
/**
 * Custom service worker, built by vite-plugin-pwa in `injectManifest` mode.
 *
 * Reproduces the previous `generateSW` behavior exactly:
 * - precache the build manifest (app shell)
 * - immediate activation (skipWaiting + clientsClaim) so updates apply fast
 * - SPA navigation fallback to index.html (excluding /api/* and /__/*)
 * - cache-first runtime caching for static images and fonts ONLY
 *
 * API responses are never cached (see sw-cache-config.ts).
 * Push/FCM handlers are intentionally absent; they ship in a later PR.
 */
import { clientsClaim } from 'workbox-core';
import { ExpirationPlugin } from 'workbox-expiration';
import {
  cleanupOutdatedCaches,
  createHandlerBoundToURL,
  precacheAndRoute,
} from 'workbox-precaching';
import { NavigationRoute, registerRoute } from 'workbox-routing';
import { CacheFirst } from 'workbox-strategies';

import {
  NAVIGATE_FALLBACK_URL,
  NAVIGATION_DENYLIST,
  STATIC_CACHE_ROUTES,
} from './core/pwa/sw-cache-config';

declare let self: ServiceWorkerGlobalScope;

// Equivalent of the previous generateSW skipWaiting/clientsClaim options:
// a new service worker version activates and takes control immediately.
self.skipWaiting();
clientsClaim();

// Precache the assets injected at build time and drop caches from old
// Workbox versions (generateSW enabled cleanupOutdatedCaches by default).
precacheAndRoute(self.__WB_MANIFEST);
cleanupOutdatedCaches();

// SPA navigation fallback to the precached app shell.
registerRoute(
  new NavigationRoute(createHandlerBoundToURL(NAVIGATE_FALLBACK_URL), {
    denylist: NAVIGATION_DENYLIST,
  }),
);

// Cache-first for static images and fonts. Nothing else is runtime-cached.
for (const route of STATIC_CACHE_ROUTES) {
  registerRoute(
    route.urlPattern,
    new CacheFirst({
      cacheName: route.cacheName,
      plugins: [
        new ExpirationPlugin({
          maxEntries: route.maxEntries,
          maxAgeSeconds: route.maxAgeSeconds,
        }),
      ],
    }),
  );
}
