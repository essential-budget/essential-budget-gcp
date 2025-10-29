import { useState, useEffect, useCallback, useMemo } from 'react';
import { ApiService } from '@/services/api/ApiService';
import { useApp } from '@/core/features/app/contexts/AppContext';
import { useAuth } from '@/core/features/user-account/contexts/AuthContext';
import { ApiUserRepository } from '@/core/features/user-account/repositories/ApiUserRepository';

interface HistoryStatus {
  count: number;
  limit: number | null;
  isPremium: boolean;
  showWarning: boolean;
  warningDismissed: boolean;
}

export const useHistoryLimitWarning = () => {
  const [historyStatus, setHistoryStatus] = useState<HistoryStatus | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [showModal, setShowModal] = useState(false);
  const { user: firebaseUser } = useAuth();
  const { settings } = useApp();
  const apiService = ApiService.getInstance();
  const userRepository = useMemo(() => new ApiUserRepository(), []);

  const checkHistoryStatus = useCallback(async () => {
    if (!firebaseUser) return;

    setIsLoading(true);
    try {
      const status = await apiService.getHistoryStatus();
      if (status) {
        setHistoryStatus(status);
        // Show modal if warning should be displayed and not dismissed
        if (status.showWarning && !status.warningDismissed && !sessionStorage.getItem('historyWarningShownThisSession')) {
          setShowModal(true);
          sessionStorage.setItem('historyWarningShownThisSession', 'true');
        }
      }
    } catch (error) {
      console.error('Failed to check history status:', error);
    } finally {
      setIsLoading(false);
    }
  }, [firebaseUser, apiService]);

  const dismissModal = useCallback(() => {
    setShowModal(false);
  }, []);

  const dismissForever = useCallback(async () => {
    if (!settings || !firebaseUser) return;

    try {
      await userRepository.setUser(firebaseUser);
      await userRepository.updateSettings({
        ...settings,
        dismissHistoryLimitWarning: true,
      });
      setShowModal(false);
      if (historyStatus) {
        setHistoryStatus({
          ...historyStatus,
          warningDismissed: true,
        });
      }
    } catch (error) {
      console.error('Failed to dismiss history warning:', error);
    }
  }, [settings, firebaseUser, userRepository, historyStatus]);

  useEffect(() => {
    checkHistoryStatus();
  }, [checkHistoryStatus]);

  return {
    historyStatus,
    isLoading,
    showModal,
    dismissModal,
    dismissForever,
    recheckStatus: checkHistoryStatus,
  };
};
