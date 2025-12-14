/**
 * Version checking and auto-update utilities
 * Checks for new versions and prompts user to reload
 */

import { StorageUtils } from './StorageUtils';

const STORAGE_KEY = 'app_version';
const CHECK_INTERVAL_MS = 5 * 60 * 1000; // Check every 5 minutes

interface VersionInfo {
  version: string;
  buildTime: string;
}

let checkIntervalId: ReturnType<typeof setInterval> | null = null;
let visibilityHandler: (() => void) | null = null;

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
 * Get the stored version from Capacitor Preferences
 */
async function getStoredVersion(): Promise<string | null> {
  try {
    return await StorageUtils.get(STORAGE_KEY);
  } catch {
    return null;
  }
}

/**
 * Store the current version in Capacitor Preferences
 */
async function storeVersion(version: string): Promise<void> {
  try {
    await StorageUtils.set(STORAGE_KEY, version);
  } catch (error) {
    console.warn('Failed to store version:', error);
  }
}

/**
 * Check if a new version is available and reload if so
 */
async function checkForUpdates(): Promise<boolean> {
  const currentVersion = await fetchCurrentVersion();

  if (!currentVersion) {
    return false;
  }

  const storedVersion = await getStoredVersion();

  // If no stored version, this is first load - store and continue
  if (!storedVersion) {
    await storeVersion(currentVersion.version);
    return false;
  }

  // If versions differ, new deployment is available
  if (storedVersion !== currentVersion.version) {
    console.log(`New version available: ${currentVersion.version} (current: ${storedVersion})`);
    await storeVersion(currentVersion.version);

    // Reload to get the latest version
    // Use location.reload(true) to force bypass cache
    window.location.reload();
    return true;
  }

  return false;
}

/**
 * Start periodic version checking
 * Call this once when the app initializes
 */
export function startVersionChecking(): void {
  // Don't run in development
  if (import.meta.env.DEV) {
    return;
  }

  // Clear any existing listeners
  stopVersionChecking();

  // Check immediately on start
  checkForUpdates();

  // Check periodically while tab is active
  checkIntervalId = setInterval(() => {
    checkForUpdates();
  }, CHECK_INTERVAL_MS);

  // Check when tab becomes visible (user switches back to app)
  visibilityHandler = () => {
    if (document.visibilityState === 'visible') {
      checkForUpdates();
    }
  };
  document.addEventListener('visibilitychange', visibilityHandler);
}

/**
 * Stop periodic version checking
 */
export function stopVersionChecking(): void {
  if (checkIntervalId) {
    clearInterval(checkIntervalId);
    checkIntervalId = null;
  }
  if (visibilityHandler) {
    document.removeEventListener('visibilitychange', visibilityHandler);
    visibilityHandler = null;
  }
}

/**
 * Manually trigger a version check
 */
export async function checkVersion(): Promise<boolean> {
  return checkForUpdates();
}
