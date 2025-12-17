import { useEffect, useRef } from 'react';
import { App } from '@capacitor/app';
import { useApp } from '@/core/features/app/contexts/AppContext';
import { dataSyncSSE } from '@/services/DataSyncSSEService';
import { PlatformService } from '@/core/features/platform/services/PlatformService';
import { checkVersion } from '@/core/utils/VersionUtils';

// Grace period before disconnecting SSE when tab is hidden (saves costs)
// Reduced from 10 minutes to 30 seconds - we refresh data on focus anyway
const SSE_DISCONNECT_GRACE_PERIOD_MS = 30 * 1000; // 30 seconds

// Inactivity detection settings
const INACTIVITY_THRESHOLD_MS = 5 * 60 * 1000; // 5 minutes
const INACTIVITY_CHECK_INTERVAL_MS = 60 * 1000; // Check every 1 minute

// Activity throttling - max once per second to reduce CPU overhead from scroll events
const ACTIVITY_THROTTLE_MS = 1000; // 1 second

/**
 * Hook to handle app lifecycle events and manage SSE connection
 *
 * Key behavior for multi-tab sync:
 * - Hidden tabs disconnect after 30 seconds (saves resources)
 * - When tab becomes visible, we ALWAYS refresh data (ensures sync)
 * - User sees fresh data in <500ms, indistinguishable from SSE updates
 *
 * Also handles:
 * - Capacitor app state changes (for native apps)
 * - User inactivity detection (disconnect after 5 min of no activity)
 * - Online/offline detection (disconnect when offline, reconnect when online)
 */
export const useAppLifecycle = () => {
  const { budgetTrackerService } = useApp();
  const lastHiddenTime = useRef<number>(0);
  const disconnectTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastActivityTime = useRef<number>(Date.now());
  const lastActivityUpdate = useRef<number>(0);
  const inactivityCheckInterval = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    let appStateListener: any;

    /**
     * Update last activity timestamp (throttled to max once per second)
     */
    const updateActivityThrottled = () => {
      const now = Date.now();

      // Skip if updated recently (throttle)
      if (now - lastActivityUpdate.current < ACTIVITY_THROTTLE_MS) {
        return;
      }
      lastActivityUpdate.current = now;

      const wasInactive = now - lastActivityTime.current > INACTIVITY_THRESHOLD_MS;
      lastActivityTime.current = now;

      // If we were disconnected due to inactivity, reconnect and refresh
      if (wasInactive && !dataSyncSSE.isConnected() && !document.hidden) {
        console.log('[Lifecycle] User activity detected after inactivity, reconnecting SSE');
        dataSyncSSE.connect();
        budgetTrackerService.refreshCurrentBudget();
      }
    };

    /**
     * Check for user inactivity periodically
     */
    const checkInactivity = () => {
      const inactiveDuration = Date.now() - lastActivityTime.current;

      if (
        inactiveDuration > INACTIVITY_THRESHOLD_MS &&
        dataSyncSSE.isConnected() &&
        !document.hidden
      ) {
        console.log(
          `[Lifecycle] User inactive for ${Math.round(inactiveDuration / 1000 / 60)}min, disconnecting SSE`
        );
        dataSyncSSE.disconnect('inactivity');
      }
    };

    /**
     * Handle when app/page becomes inactive
     */
    const handleBecameInactive = (source: 'app' | 'page') => {
      lastHiddenTime.current = Date.now();
      const graceSecs = SSE_DISCONNECT_GRACE_PERIOD_MS / 1000;
      console.log(`[Lifecycle] ${source} inactive, will disconnect SSE in ${graceSecs}s if still inactive...`);

      // Clear any existing timeout and schedule new one
      if (disconnectTimeoutRef.current) {
        clearTimeout(disconnectTimeoutRef.current);
      }

      disconnectTimeoutRef.current = setTimeout(() => {
        console.log('[Lifecycle] Grace period expired, disconnecting SSE to save costs...');
        dataSyncSSE.disconnect('tab-hidden');
        disconnectTimeoutRef.current = null;
      }, SSE_DISCONNECT_GRACE_PERIOD_MS);
    };

    /**
     * Handle when app/page becomes active
     */
    const handleBecameActive = async (source: 'app' | 'page') => {
      // Cancel pending disconnect
      if (disconnectTimeoutRef.current) {
        clearTimeout(disconnectTimeoutRef.current);
        disconnectTimeoutRef.current = null;
        console.log(`[Lifecycle] ${source} active, cancelled pending SSE disconnect`);
      }

      const timeSinceHidden = Date.now() - lastHiddenTime.current;
      console.log(`[Lifecycle] ${source} active (was inactive for ${Math.round(timeSinceHidden / 1000)}s)`);

      // Reset activity timestamp
      lastActivityTime.current = Date.now();

      // Reconnect SSE if it was disconnected
      if (!dataSyncSSE.isConnected()) {
        console.log('[Lifecycle] Reconnecting SSE...');
        await dataSyncSSE.connect();
      }

      // ALWAYS refresh data when returning from hidden state
      // This ensures multi-tab sync works even with short grace periods
      // The refresh is fast (<200ms) and ensures user sees latest data
      if (lastHiddenTime.current > 0) {
        console.log('[Lifecycle] Refreshing data for multi-tab sync...');
        await budgetTrackerService.refreshCurrentBudget();
      }

      // Check for app updates when user returns (non-blocking)
      checkVersion();
    };

    /**
     * Handle app state changes (for native apps via Capacitor)
     */
    const handleAppStateChange = (state: { isActive: boolean }) => {
      if (state.isActive) {
        handleBecameActive('app');
      } else {
        handleBecameInactive('app');
      }
    };

    /**
     * Handle page visibility changes (for web/PWA)
     */
    const handleVisibilityChange = () => {
      if (document.hidden) {
        handleBecameInactive('page');
      } else {
        handleBecameActive('page');
      }
    };

    /**
     * Handle browser online event
     */
    const handleOnline = () => {
      console.log('[Lifecycle] Browser back online, attempting to reconnect SSE...');
      if (!dataSyncSSE.isConnected()) {
        dataSyncSSE.connect();
      }
    };

    /**
     * Handle browser offline event
     */
    const handleOffline = () => {
      console.log('[Lifecycle] Browser offline, disconnecting SSE');
      dataSyncSSE.disconnect('error');
    };

    // Subscribe to app state changes (Capacitor - native apps only)
    // On web, visibilitychange handles this; adding both causes duplicate events
    if (PlatformService.isNative()) {
      App.addListener('appStateChange', handleAppStateChange).then(listener => {
        appStateListener = listener;
      });
    }

    // Page visibility (web/PWA)
    document.addEventListener('visibilitychange', handleVisibilityChange);

    // Online/offline events
    if (typeof window !== 'undefined') {
      window.addEventListener('online', handleOnline);
      window.addEventListener('offline', handleOffline);
    }

    // Track user activity on these events (throttled to reduce CPU overhead)
    const activityEvents = ['mousedown', 'mousemove', 'keypress', 'touchstart', 'scroll'];
    activityEvents.forEach((eventName) => {
      document.addEventListener(eventName, updateActivityThrottled, { passive: true });
    });

    // Start inactivity check interval
    inactivityCheckInterval.current = setInterval(checkInactivity, INACTIVITY_CHECK_INTERVAL_MS);

    // Cleanup listeners
    return () => {
      if (appStateListener) {
        appStateListener.remove();
      }
      if (disconnectTimeoutRef.current) {
        clearTimeout(disconnectTimeoutRef.current);
      }
      if (inactivityCheckInterval.current) {
        clearInterval(inactivityCheckInterval.current);
      }
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      if (typeof window !== 'undefined') {
        window.removeEventListener('online', handleOnline);
        window.removeEventListener('offline', handleOffline);
      }
      activityEvents.forEach((eventName) => {
        document.removeEventListener(eventName, updateActivityThrottled);
      });
    };
  }, [budgetTrackerService]);
};
