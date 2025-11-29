import { useEffect, useRef } from 'react';
import { App } from '@capacitor/app';
import { useApp } from '@/core/features/app/contexts/AppContext';
import { dataSyncSSE } from '@/services/DataSyncSSEService';

const REFRESH_THRESHOLD_MS = 5 * 60 * 1000; // 5 minutes
const SSE_DISCONNECT_GRACE_PERIOD_MS = 10 * 60 * 1000; // 10 minutes grace period before disconnecting SSE

/**
 * Hook to handle app lifecycle events and refresh data when app becomes active
 */
export const useAppLifecycle = () => {
  const { budgetTrackerService } = useApp();
  const lastHiddenTime = useRef<number>(0);
  const disconnectTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    let appStateListener: any;

    // Shared handler for when app/page becomes inactive
    const handleBecameInactive = (source: 'app' | 'page') => {
      lastHiddenTime.current = Date.now();
      const graceMins = SSE_DISCONNECT_GRACE_PERIOD_MS / 60000;
      console.log(`[Lifecycle] ${source} inactive, will disconnect SSE in ${graceMins} mins if still inactive...`);

      // Clear any existing timeout and schedule new one
      if (disconnectTimeoutRef.current) {
        clearTimeout(disconnectTimeoutRef.current);
      }

      disconnectTimeoutRef.current = setTimeout(() => {
        console.log('[Lifecycle] Grace period expired, disconnecting SSE to save costs...');
        dataSyncSSE.disconnect();
        disconnectTimeoutRef.current = null;
      }, SSE_DISCONNECT_GRACE_PERIOD_MS);
    };

    // Shared handler for when app/page becomes active
    const handleBecameActive = async (source: 'app' | 'page') => {
      // Cancel pending disconnect
      if (disconnectTimeoutRef.current) {
        clearTimeout(disconnectTimeoutRef.current);
        disconnectTimeoutRef.current = null;
        console.log(`[Lifecycle] ${source} active, cancelled pending SSE disconnect`);
      }

      const timeSinceHidden = Date.now() - lastHiddenTime.current;
      console.log(`[Lifecycle] ${source} active (was inactive for ${Math.round(timeSinceHidden / 1000)}s)`);

      // Reconnect SSE if it was disconnected
      if (!dataSyncSSE.isConnected()) {
        console.log('[Lifecycle] Reconnecting SSE...');
        await dataSyncSSE.connect();
      }

      // Refresh data if inactive for > threshold
      if (timeSinceHidden > REFRESH_THRESHOLD_MS) {
        console.log('[Lifecycle] Was inactive for > 5 minutes, refreshing data...');
        const currentBudget = await budgetTrackerService.getSelectedBudget();
        if (currentBudget) {
          await budgetTrackerService.selectBudget(currentBudget.id);
        }
      }
    };

    // Handle app state changes (for native apps)
    const handleAppStateChange = (state: { isActive: boolean }) => {
      if (state.isActive) {
        handleBecameActive('app');
      } else {
        handleBecameInactive('app');
      }
    };

    // Handle page visibility changes (for web/PWA)
    const handleVisibilityChange = () => {
      if (document.hidden) {
        handleBecameInactive('page');
      } else {
        handleBecameActive('page');
      }
    };

    // Subscribe to app state changes
    App.addListener('appStateChange', handleAppStateChange).then(listener => {
      appStateListener = listener;
    });

    document.addEventListener('visibilitychange', handleVisibilityChange);

    // Cleanup listeners
    return () => {
      if (appStateListener) {
        appStateListener.remove();
      }
      if (disconnectTimeoutRef.current) {
        clearTimeout(disconnectTimeoutRef.current);
      }
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [budgetTrackerService]);
};
