import { useEffect } from 'react';
import { App } from '@capacitor/app';
import { useApp } from '@/core/features/app/contexts/AppContext';

/**
 * Hook to handle app lifecycle events and refresh data when app becomes active
 */
export const useAppLifecycle = () => {
  const { budgetTrackerService } = useApp();

  useEffect(() => {
    let appStateListener: any;

    // Handle app state changes
    const handleAppStateChange = async (state: { isActive: boolean }) => {
      if (state.isActive) {
        console.log('App became active, refreshing data...');
        
        // Refresh the current budget's data to ensure we have latest changes
        const currentBudget = await budgetTrackerService.getSelectedBudget();
        if (currentBudget) {
          // Re-select the budget to refresh all listeners
          await budgetTrackerService.selectBudget(currentBudget.id);
        }
      }
    };

    // Subscribe to app state changes
    App.addListener('appStateChange', handleAppStateChange).then(listener => {
      appStateListener = listener;
    });

    // Handle page visibility changes for web/PWA
    const handleVisibilityChange = async () => {
      if (!document.hidden) {
        console.log('Page became visible, refreshing data...');
        
        const currentBudget = await budgetTrackerService.getSelectedBudget();
        if (currentBudget) {
          // Re-select the budget to refresh all listeners
          await budgetTrackerService.selectBudget(currentBudget.id);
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