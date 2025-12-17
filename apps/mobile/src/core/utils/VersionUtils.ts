/**
 * Version checking and update notification utilities
 * Checks for new versions and notifies user via callback (no auto-reload)
 *
 * KEY DESIGN: We compare against a BUILD-TIME embedded version, not stored preferences.
 * This guarantees that old JavaScript will always detect a mismatch with new deployments,
 * even if a previous reload attempt failed to fetch fresh assets.
 *
 * IMPORTANT: We do NOT auto-reload because users may have unsaved changes.
 * Instead, we call a callback so the app can show a notification/toast.
 */

// This version is embedded at build time via Vite's define plugin
// It represents the version THIS JavaScript bundle was built with
declare const __APP_VERSION__: string;

const CHECK_INTERVAL_MS = 5 * 60 * 1000; // Check every 5 minutes

interface VersionInfo {
  version: string;
  buildTime: string;
}

let checkIntervalId: ReturnType<typeof setInterval> | null = null;
let updateAvailableCallback: ((newVersion: string) => void) | null = null;
let hasNotifiedUser = false; // Only notify once per session until they reload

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
 * Fetch the current deployed version from version.json
 */
async function fetchCurrentVersion(): Promise<VersionInfo | null> {
  try {
    // Add timestamp to prevent caching
    const response = await fetch(`/version.json?t=${Date.now()}`, {
      cache: 'no-store',
      headers: {
        'Cache-Control': 'no-cache',
      },
    });

    if (!response.ok) {
      console.warn('Failed to fetch version info:', response.status);
      return null;
    }

    return await response.json();
  } catch (error) {
    console.warn('Error fetching version info:', error);
    return null;
  }
}

/**
 * Check if a new version is available.
 *
 * Compares the BUILD-TIME version (embedded in this JS) against the server's version.json.
 * This ensures old JavaScript will ALWAYS detect a mismatch, regardless of localStorage state.
 *
 * Does NOT auto-reload - instead calls the registered callback so the app can
 * show a notification and let the user choose when to update.
 */
async function checkForUpdates(): Promise<boolean> {
  const serverVersion = await fetchCurrentVersion();

  if (!serverVersion) {
    return false;
  }

  const embeddedVersion = getEmbeddedVersion();

  // If no embedded version (shouldn't happen in production), skip check
  if (!embeddedVersion) {
    console.warn('No embedded version found, skipping version check');
    return false;
  }

  // Compare BUILD-TIME version against server version
  // If they differ, this JavaScript is outdated
  if (embeddedVersion !== serverVersion.version) {
    console.log(
      `New version available: ${serverVersion.version} (running: ${embeddedVersion})`,
    );

    // Only notify once per session to avoid spamming the user
    if (!hasNotifiedUser && updateAvailableCallback) {
      hasNotifiedUser = true;
      updateAvailableCallback(serverVersion.version);
    }

    return true;
  }

  return false;
}

/**
 * Start periodic version checking
 * Call this once when the app initializes
 *
 * @param onUpdateAvailable - Callback fired when a new version is detected.
 *                            Use this to show a toast/notification to the user.
 *                            Only called once per session until user reloads.
 *
 * Note: Visibility-based checking is handled by useAppLifecycle hook which calls
 * checkVersion() when the user returns to the app. This consolidates all
 * "user came back" logic in one place.
 */
export function startVersionChecking(
  onUpdateAvailable?: (newVersion: string) => void,
): void {
  // Don't run in development
  if (import.meta.env.DEV) {
    return;
  }

  // Clear any existing listeners
  stopVersionChecking();

  // Store the callback
  updateAvailableCallback = onUpdateAvailable || null;
  hasNotifiedUser = false;

  // Check immediately on start
  checkForUpdates();

  // Check periodically while tab is active
  checkIntervalId = setInterval(() => {
    checkForUpdates();
  }, CHECK_INTERVAL_MS);
}

/**
 * Stop periodic version checking
 */
export function stopVersionChecking(): void {
  if (checkIntervalId) {
    clearInterval(checkIntervalId);
    checkIntervalId = null;
  }
  updateAvailableCallback = null;
}

/**
 * Manually trigger a version check
 */
export async function checkVersion(): Promise<boolean> {
  return checkForUpdates();
}

/**
 * Reload the page to apply the new version.
 * Call this when the user clicks "Update Now" in the notification.
 */
export function applyUpdate(): void {
  window.location.reload();
}

/**
 * Get the current running version (embedded at build time)
 */
export function getCurrentVersion(): string {
  return getEmbeddedVersion() || 'unknown';
}
