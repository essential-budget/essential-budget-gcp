import { useEffect, useRef } from 'react';
import { App } from '@capacitor/app';
import { useApp } from '@/core/features/app/contexts/AppContext';
import { dataSyncSSE } from '@/services/DataSyncSSEService';
import { PlatformService } from '@/core/features/platform/services/PlatformService';
import { retryWithBackoff } from '@/utils/retryWithBackoff';
import { sseCircuitBreaker } from '@/services/sse/SSECircuitBreaker';
import { refetchRateLimiter } from '@/services/sse/RefetchRateLimiter';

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
  const { budgetTrackerService, isPostgresUserReady, refreshStartupLanes } =
    useApp();
  const lastHiddenTime = useRef<number>(0);
  const disconnectTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );
  const lastActivityTime = useRef<number>(Date.now());
  const lastActivityUpdate = useRef<number>(0);
  const inactivityCheckInterval = useRef<ReturnType<typeof setInterval> | null>(
    null,
  );

  useEffect(() => {
    let appStateListener: any;

    /**
     * Update last activity timestamp (throttled to max once per second)
     */
    const updateActivityThrottled = async () => {
      const now = Date.now();

      // Skip if updated recently (throttle)
      if (now - lastActivityUpdate.current < ACTIVITY_THROTTLE_MS) {
        return;
      }
      lastActivityUpdate.current = now;

      const wasInactive =
        now - lastActivityTime.current > INACTIVITY_THRESHOLD_MS;
      lastActivityTime.current = now;

      // If we were disconnected due to inactivity, reconnect
      // NOTE: Don't call refreshCurrentBudget() here - handleReconnection in
      // SSE handlers will automatically refresh data when SSE connects.
      // Calling both causes double data loading and UI issues (spinner stuck).
      if (
        wasInactive &&
        isPostgresUserReady &&
        !dataSyncSSE.isOpenOrConnecting() &&
        !document.hidden
      ) {
        // Check circuit breaker first - prevents hammering when SSE is down
        if (!sseCircuitBreaker.canAttemptConnection()) {
          console.warn(
            '[Lifecycle] SSE circuit breaker open, skipping connection attempt',
          );
          // No network attempt happens while the breaker is open; this only
          // arms the client's half-open retry timer so sync self-heals even
          // if no further lifecycle transition ever fires.
          dataSyncSSE.connect();
          if (refetchRateLimiter.canRefetch()) {
            await budgetTrackerService.refreshCurrentBudget();
            refetchRateLimiter.markRefetched();
          }
          return;
        }

        dataSyncSSE.connect();

        const connected = await retryWithBackoff(
          () => dataSyncSSE.waitForConnection(5000),
          { maxRetries: 3, shouldRetry: (result) => !result },
        );

        if (connected) {
          sseCircuitBreaker.onSuccess();
        } else {
          sseCircuitBreaker.onFailure();

          // Fallback refetch (rate limited to prevent storms)
          if (refetchRateLimiter.canRefetch()) {
            console.warn(
              '[SSE] Connection failed after retries, triggering refetch',
            );
            await budgetTrackerService.refreshCurrentBudget();
            refetchRateLimiter.markRefetched();
          }
        }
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
        dataSyncSSE.disconnect('inactivity');
      }
    };

    /**
     * Handle when app/page becomes inactive
     */
    const handleBecameInactive = () => {
      lastHiddenTime.current = Date.now();

      // Clear any existing timeout and schedule new one
      if (disconnectTimeoutRef.current) {
        clearTimeout(disconnectTimeoutRef.current);
      }

      disconnectTimeoutRef.current = setTimeout(() => {
        dataSyncSSE.disconnect('tab-hidden');
        disconnectTimeoutRef.current = null;
      }, SSE_DISCONNECT_GRACE_PERIOD_MS);
    };

    /**
     * Handle when app/page becomes active
     */
    const handleBecameActive = async () => {
      // Cancel pending disconnect
      if (disconnectTimeoutRef.current) {
        clearTimeout(disconnectTimeoutRef.current);
        disconnectTimeoutRef.current = null;
      }

      // Reset activity timestamp
      lastActivityTime.current = Date.now();

      // Reconnect SSE if it was disconnected (or a reconnect was deferred while hidden)
      if (
        isPostgresUserReady &&
        (!dataSyncSSE.isOpenOrConnecting() || dataSyncSSE.hasPendingReconnect())
      ) {
        // Check circuit breaker first
        if (!sseCircuitBreaker.canAttemptConnection()) {
          console.warn(
            '[Lifecycle] SSE circuit breaker open, skipping connection attempt',
          );
          // Arms the client's half-open retry timer (no network attempt
          // while the breaker is open); see updateActivityThrottled above.
          dataSyncSSE.connect();
          if (refetchRateLimiter.canRefetch()) {
            await budgetTrackerService.refreshCurrentBudget();
            refetchRateLimiter.markRefetched();
          }
        } else {
          dataSyncSSE.connect();

          const connected = await retryWithBackoff(
            () => dataSyncSSE.waitForConnection(5000),
            { maxRetries: 3, shouldRetry: (result) => !result },
          );

          if (connected) {
            sseCircuitBreaker.onSuccess();
          } else {
            sseCircuitBreaker.onFailure();

            if (refetchRateLimiter.canRefetch()) {
              console.warn(
                '[SSE] Connection failed after retries, triggering refetch',
              );
              await budgetTrackerService.refreshCurrentBudget();
              refetchRateLimiter.markRefetched();
            }
          }
        }
      }

      // Always refresh when returning from background to ensure data freshness.
      // Startup lanes use generation guards so stale pre-resume responses cannot
      // overwrite newer lane state. Current-budget refresh keeps its existing
      // isLoadingBudget guard to avoid duplicate loads.
      if (isPostgresUserReady && lastHiddenTime.current > 0) {
        await Promise.allSettled([
          refreshStartupLanes(),
          budgetTrackerService.refreshCurrentBudget(),
        ]);
      }
    };

    /**
     * Handle app state changes (for native apps via Capacitor)
     */
    const handleAppStateChange = (state: { isActive: boolean }) => {
      if (state.isActive) {
        handleBecameActive();
      } else {
        handleBecameInactive();
      }
    };

    /**
     * Handle page visibility changes (for web/PWA)
     */
    const handleVisibilityChange = () => {
      if (document.hidden) {
        handleBecameInactive();
      } else {
        handleBecameActive();
      }
    };

    /**
     * Handle browser online event
     */
    const handleOnline = () => {
      if (isPostgresUserReady && !dataSyncSSE.isOpenOrConnecting()) {
        dataSyncSSE.connect();
      }
    };

    /**
     * Handle browser offline event
     */
    const handleOffline = () => {
      dataSyncSSE.disconnect('error');
    };

    /**
     * Handle page unload (refresh, close tab, navigation away, bfcache entry).
     *
     * Without this, browsers don't propagate SSE connection closure to the
     * server promptly — the TCP connection just goes silent, and the server
     * only reaps the zombie via heartbeat timeout (~5 min). That accumulation
     * during rapid refreshes was the "client SSE multiplication" pattern
     * observed in the 2026-04-22 incident (see docs/production-incidents/).
     *
     * Using `pagehide` (not `beforeunload`) because:
     *   - Fires reliably on all unload paths including bfcache entry
     *   - Does not show "Are you sure you want to leave" prompts
     *   - Works on mobile Safari where `beforeunload` is unreliable
     */
    const handlePageHide = () => {
      // Cancel any pending tab-hidden disconnect — we're disconnecting now.
      if (disconnectTimeoutRef.current) {
        clearTimeout(disconnectTimeoutRef.current);
        disconnectTimeoutRef.current = null;
      }
      // Abort the SSE fetch synchronously so the close signal reaches the
      // server before the browser tears down the JS context.
      dataSyncSSE.disconnect('page-unload');
    };

    // Subscribe to app state changes (Capacitor - native apps only)
    // On web, visibilitychange handles this; adding both causes duplicate events
    if (PlatformService.isNative()) {
      App.addListener('appStateChange', handleAppStateChange).then(
        (listener) => {
          appStateListener = listener;
        },
      );
    }

    // Page visibility (web/PWA)
    document.addEventListener('visibilitychange', handleVisibilityChange);

    // Online/offline events + page unload cleanup
    if (typeof window !== 'undefined') {
      window.addEventListener('online', handleOnline);
      window.addEventListener('offline', handleOffline);
      window.addEventListener('pagehide', handlePageHide);
    }

    // Track user activity on these events (throttled to reduce CPU overhead)
    const activityEvents = [
      'mousedown',
      'mousemove',
      'keypress',
      'touchstart',
      'scroll',
    ];
    activityEvents.forEach((eventName) => {
      document.addEventListener(eventName, updateActivityThrottled, {
        passive: true,
      });
    });

    // Start inactivity check interval
    inactivityCheckInterval.current = setInterval(
      checkInactivity,
      INACTIVITY_CHECK_INTERVAL_MS,
    );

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
        window.removeEventListener('pagehide', handlePageHide);
      }
      activityEvents.forEach((eventName) => {
        document.removeEventListener(eventName, updateActivityThrottled);
      });
    };
  }, [budgetTrackerService, isPostgresUserReady, refreshStartupLanes]);
};
