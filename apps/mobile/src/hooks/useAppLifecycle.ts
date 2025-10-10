import { useEffect, useRef } from 'react';
import { App } from '@capacitor/app';
import { useApp } from '@/core/features/app/contexts/AppContext';
import { dataSyncSSE } from '@/services/DataSyncSSEService';

/**
 * Hook to handle app lifecycle events and refresh data when app becomes active
 */
export const useAppLifecycle = () => {
  const { budgetTrackerService } = useApp();
  const lastHiddenTime = useRef<number>(0);
  const REFRESH_THRESHOLD_MS = 5 * 60 * 1000; // 5 minutes

  useEffect(() => {
    let appStateListener: any;

    // Handle app state changes (for native apps)
    const handleAppStateChange = async (state: { isActive: boolean }) => {
      if (state.isActive) {
        // App is now active - reconnect SSE
        const timeSinceHidden = Date.now() - lastHiddenTime.current;
        console.log(`App active (was inactive for ${Math.round(timeSinceHidden / 1000)}s), reconnecting SSE...`);

        // Always reconnect SSE when becoming active
        if (!dataSyncSSE.isConnected()) {
          await dataSyncSSE.connect();
        }

        // Refresh data if inactive for > 5 minutes
        if (timeSinceHidden > REFRESH_THRESHOLD_MS) {
          console.log('Was inactive for > 5 minutes, refreshing data...');
          const currentBudget = await budgetTrackerService.getSelectedBudget();
          if (currentBudget) {
            await budgetTrackerService.selectBudget(currentBudget.id);
          }
        }
      } else {
        // App is now inactive - disconnect SSE to free Cloud Run instances
        console.log('App inactive, disconnecting SSE to save costs...');
        lastHiddenTime.current = Date.now();
        dataSyncSSE.disconnect();
      }
    };

    // Subscribe to app state changes
    App.addListener('appStateChange', handleAppStateChange).then(listener => {
      appStateListener = listener;
    });

    // Handle page visibility changes for web/PWA
    const handleVisibilityChange = async () => {
      if (document.hidden) {
        // Page is now hidden - disconnect SSE to free Cloud Run instances
        console.log('Page hidden, disconnecting SSE to save costs...');
        lastHiddenTime.current = Date.now();
        dataSyncSSE.disconnect();
      } else {
        // Page is now visible - reconnect SSE
        const timeSinceHidden = Date.now() - lastHiddenTime.current;
        console.log(`Page visible (was hidden for ${Math.round(timeSinceHidden / 1000)}s), reconnecting SSE...`);

        // Always reconnect SSE when becoming visible
        if (!dataSyncSSE.isConnected()) {
          await dataSyncSSE.connect();
        }

        // Refresh data if hidden for > 5 minutes
        if (timeSinceHidden > REFRESH_THRESHOLD_MS) {
          console.log('Was hidden for > 5 minutes, refreshing data...');
          const currentBudget = await budgetTrackerService.getSelectedBudget();
          if (currentBudget) {
            await budgetTrackerService.selectBudget(currentBudget.id);
          }
        }
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);

    // Cleanup listeners
    return () => {
      if (appStateListener) {
        appStateListener.remove();
      }
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [budgetTrackerService]);
};