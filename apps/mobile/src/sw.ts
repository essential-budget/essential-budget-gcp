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
 *
 * Push: this worker also hosts the FCM background handler. The backend
 * sends DATA-ONLY messages, so nothing displays automatically; the handler
 * applies the same-device dedup (skip the OS notification when a visible
 * app window exists; the SSE toast is the alert there) and renders via
 * push-handlers.ts. Foreground messages are delivered by FCM to the page
 * (onMessage), where they are deliberately a no-op.
 */
import { initializeApp } from 'firebase/app';
import { getMessaging, onBackgroundMessage } from 'firebase/messaging/sw';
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
  buildOsNotification,
  resolveClickUrl,
  shouldShowOsNotification,
  type PushMessageData,
} from './core/pwa/push-handlers';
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

// ---------------------------------------------------------------------------
// FCM web push (data-only messages; see module docblock)
// ---------------------------------------------------------------------------

try {
  const firebaseApp = initializeApp({
    apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
    authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
    projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
    storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
    messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
    appId: import.meta.env.VITE_FIREBASE_APP_ID,
  });
  const messaging = getMessaging(firebaseApp);

  onBackgroundMessage(messaging, async (payload) => {
    const data = (payload.data ?? {}) as PushMessageData;

    // Same-device dedup: a visible app window means the SSE toast is the
    // alert; skip the OS notification there and ONLY there.
    const show = await shouldShowOsNotification(() =>
      self.clients.matchAll({ type: 'window', includeUncontrolled: true }),
    );
    if (!show) {
      return;
    }

    const spec = buildOsNotification(data);
    await self.registration.showNotification(spec.title, spec.options);
  });
} catch (error) {
  // Push is an optional capability; precaching and the app shell must keep
  // working even if FCM fails to initialize (e.g. missing config).
  console.error('[SW] FCM initialization failed; push disabled:', error);
}

// Tap on an OS notification: focus an existing app window and navigate to
// the notification's URL, or open a new window.
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = resolveClickUrl(event.notification.data);

  event.waitUntil(
    (async () => {
      const windowClients = await self.clients.matchAll({
        type: 'window',
        includeUncontrolled: true,
      });
      const existing = windowClients[0];
      if (existing) {
        await existing.focus();
        try {
          await existing.navigate(url);
        } catch {
          // Some browsers refuse SW-initiated navigation; the window is
          // focused, which is the important part.
        }
        return;
      }
      await self.clients.openWindow(url);
    })(),
  );
});
