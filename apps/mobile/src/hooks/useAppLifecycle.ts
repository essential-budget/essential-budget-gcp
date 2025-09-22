import { useEffect, useRef } from 'react';
import { App } from '@capacitor/app';
import { useApp } from '@/core/features/app/contexts/AppContext';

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
        console.log('App became active, checking if refresh needed...');

        // Only refresh if we've been inactive for more than threshold
        const timeSinceHidden = Date.now() - lastHiddenTime.current;
        if (timeSinceHidden > REFRESH_THRESHOLD_MS) {
          console.log('App was hidden for > 5 minutes, refreshing data...');
          const currentBudget = await budgetTrackerService.getSelectedBudget();
          if (currentBudget) {
            // Re-select the budget to refresh all listeners
            await budgetTrackerService.selectBudget(currentBudget.id);
          }
        } else {
          console.log('App was hidden for < 5 minutes, skipping refresh');
        }
      } else {
        // Record when app becomes inactive
        lastHiddenTime.current = Date.now();
      }
    };

    // Subscribe to app state changes
    App.addListener('appStateChange', handleAppStateChange).then(listener => {
      appStateListener = listener;
    });

    // Handle page visibility changes for web/PWA
    const handleVisibilityChange = async () => {
      if (document.hidden) {
        // Record when page becomes hidden
        lastHiddenTime.current = Date.now();
      } else {
        // Check if we need to refresh when page becomes visible
        const timeSinceHidden = Date.now() - lastHiddenTime.current;
        if (timeSinceHidden > REFRESH_THRESHOLD_MS) {
          console.log('Page was hidden for > 5 minutes, refreshing data...');
          const currentBudget = await budgetTrackerService.getSelectedBudget();
          if (currentBudget) {
            await budgetTrackerService.selectBudget(currentBudget.id);
          }
        } else {
          console.log('Page became visible (hidden for < 5 minutes, no refresh needed)');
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