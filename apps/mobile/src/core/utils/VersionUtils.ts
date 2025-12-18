/**
 * Version utilities
 *
 * Provides access to the build-time embedded version for:
 * - Passing to backend when fetching notifications (to detect app updates)
 * - Displaying in the UI (settings, about page, etc.)
 *
 * NOTE: We no longer poll version.json. App updates are now detected via:
 * 1. Backend registers new versions in app_updates table (via CI/CD)
 * 2. NotificationContext fetches notifications with currentVersion param
 * 3. Backend merges pending app_update into response if newer version exists
 * 4. Notifications are refreshed on SSE reconnect (which happens after backend deploy)
 */

// This version is embedded at build time via Vite's define plugin
// It represents the version THIS JavaScript bundle was built with
declare const __APP_VERSION__: string;

/**
 * Get the version this JavaScript was built with.
 */
function getEmbeddedVersion(): string | undefined {
  try {
    // __APP_VERSION__ is defined at build time by Vite
    return typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Reload the page to apply the new version.
 * Call this when the user clicks "Update Now" in the notification.
 *
 * Uses cache-busting query param to ensure browser fetches fresh assets.
 * Vite uses content-hashed filenames, but the initial index.html may be cached.
 */
export function applyUpdate(): void {
  // Add cache-busting query param to force fresh index.html fetch
  const url = new URL(window.location.href);
  url.searchParams.set('_v', Date.now().toString());
  window.location.href = url.toString();
}

/**
 * Get the current running version (embedded at build time)
 */
export function getCurrentVersion(): string {
  return getEmbeddedVersion() || 'unknown';
}
