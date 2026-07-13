import { useCallback, useEffect, useState } from 'react';
import { useApp } from '@/core/features/app/contexts/AppContext';
import { useAuth } from '@/core/features/user-account/contexts/AuthContext';
import {
  ugcConsentApi,
  type UGCConsentStatus,
} from '@/services/api/entities/UGCConsentApiService';

export function useUGCConsent(): {
  status: UGCConsentStatus;
  retry: () => void;
} {
  const { user } = useAuth();
  const { isPostgresUserReady } = useApp();
  const [status, setStatus] = useState(ugcConsentApi.status);

  useEffect(() => {
    const subscription = ugcConsentApi.status$.subscribe(setStatus);
    return () => subscription.unsubscribe();
  }, []);

  useEffect(() => {
    ugcConsentApi.setUser(user?.uid ?? null);
  }, [user?.uid]);

  useEffect(() => {
    if (!user || !isPostgresUserReady || status !== 'unknown') return;
    void ugcConsentApi.checkConsent().catch(() => {});
  }, [isPostgresUserReady, status, user]);

  const retry = useCallback(() => {
    void ugcConsentApi.checkConsent().catch(() => {});
  }, []);

  return { status, retry };
}
