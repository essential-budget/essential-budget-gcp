import {
  createContext,
  useContext,
  useEffect,
  useState,
  useRef,
  useCallback,
  useMemo,
} from 'react';
import { User, onAuthStateChanged } from 'firebase/auth';
import { auth } from '@/core/config/firebase-config';
import { dataSyncSSE } from '@/services/DataSyncSSEService';
import { ApiClient } from '@/services/api/ApiClient';
import { EntityStateStore } from '@/services/api/EntityStateStore';
import {
  SubscriptionInfo,
  SubscriptionStatus,
  buildSubscriptionInfo,
} from '@/core/features/user-account/types/subscription';
import { UserBootstrapService } from '@/core/features/user-account/services/UserBootstrapService';
import { subscriptionService } from '@/core/features/subscription/services/SubscriptionService';

// Timeout before triggering IndexedDB recovery (Safari auth iframe caching issue)
// 5 seconds is enough for slow connections; stuck state hangs indefinitely
const AUTH_INIT_TIMEOUT_MS = 5000;

export interface AiQuota {
  percentUsed: number;
  usedCents: number;
  limitCents: number;
  remainingCents?: number;
}

interface AuthContextType {
  user: User | null;
  loading: boolean;
  // Cached user data (fetched once on login, refreshed on demand)
  username: string | null;
  aiQuota: AiQuota | null;
  subscriptionInfo: SubscriptionInfo | null;
  hasActiveSubscription: boolean;
  refreshUsername: () => Promise<void>;
  refreshAiQuota: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType>({
  user: null,
  loading: true,
  username: null,
  aiQuota: null,
  subscriptionInfo: null,
  hasActiveSubscription: false,
  refreshUsername: async () => {},
  refreshAiQuota: async () => {},
});

/**
 * Clears Firebase's IndexedDB databases and reloads the page.
 * This recovers from Safari's auth iframe caching issue where
 * onAuthStateChanged hangs indefinitely due to stuck IndexedDB.
 * @see https://github.com/firebase/firebase-js-sdk/issues/7888
 */
async function recoverFromStuckAuth(): Promise<void> {
  console.warn(
    '[AuthContext] Auth initialization stuck, clearing IndexedDB and reloading...',
  );

  try {
    // Get all IndexedDB databases
    if (indexedDB.databases) {
      const databases = await indexedDB.databases();
      const deletePromises = databases
        .filter((db) => db.name?.startsWith('firebase'))
        .map((db) => {
          return new Promise<void>((resolve) => {
            const request = indexedDB.deleteDatabase(db.name!);
            request.onsuccess = () => resolve();
            request.onerror = () => resolve(); // Continue even if delete fails
            request.onblocked = () => resolve();
          });
        });
      await Promise.all(deletePromises);
    }
  } catch (error) {
    console.error('[AuthContext] Error clearing IndexedDB:', error);
  }

  // Force reload to reinitialize with fresh state
  window.location.reload();
}

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [username, setUsername] = useState<string | null>(null);
  const [aiQuota, setAiQuota] = useState<AiQuota | null>(null);
  const [subscriptionInfo, setSubscriptionInfo] =
    useState<SubscriptionInfo | null>(null);
  const authInitializedRef = useRef(false);
  const recoveryTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const hasActiveSubscription =
    subscriptionInfo?.status === SubscriptionStatus.Active;

  // Fetch username from API (called once on login, refreshed after profile edits)
  const refreshUsername = useCallback(async () => {
    try {
      const apiClient = ApiClient.getInstance();
      const response = await apiClient.request<{ username: string | null }>(
        'GET',
        '/api/users/username',
      );
      setUsername(response.username);
      if (user?.uid) {
        UserBootstrapService.updateCached(user.uid, (current) =>
          current
            ? {
                ...current,
                username: response.username,
              }
            : current,
        );
      }
    } catch (error) {
      console.debug('[AuthContext] Failed to fetch username:', error);
    }
  }, [user?.uid]);

  // Fetch AI quota from API (called once on login, refreshed after AI operations)
  const refreshAiQuota = useCallback(async () => {
    try {
      const apiClient = ApiClient.getInstance();
      const response = await apiClient.request<AiQuota>(
        'GET',
        '/api/generate/quota',
      );
      setAiQuota(response);
      if (user?.uid) {
        UserBootstrapService.updateCached(user.uid, (current) =>
          current
            ? {
                ...current,
                aiQuota: {
                  ...current.aiQuota,
                  ...response,
                },
              }
            : current,
        );
      }
    } catch (error) {
      console.debug('[AuthContext] Failed to fetch AI quota:', error);
    }
  }, [user?.uid]);

  // Subscribe to AI quota refresh events (triggered after icon generation via SSE)
  useEffect(() => {
    const subscription =
      EntityStateStore.getInstance().aiQuotaRefresh$.subscribe(() => {
        refreshAiQuota();
      });

    return () => {
      subscription.unsubscribe();
    };
  }, [refreshAiQuota]);

  // AuthContext observes bootstrap data, but AppContext owns when bootstrap
  // loads so it cannot race ahead of backend-user readiness.
  useEffect(() => {
    if (!user?.uid) return;

    return UserBootstrapService.subscribe((userId, data) => {
      if (userId !== user.uid || !data) {
        return;
      }

      setUsername(data.username);
      setAiQuota(data.aiQuota);
      setSubscriptionInfo(data.subscriptionInfo);
      subscriptionService.hydrateFromBootstrap(data.subscription);
    });
  }, [user?.uid]);

  // Mirror the canonical subscription state into the AuthContext handle.
  // The web `subscriptionService` is hydrated from `/api/users/bootstrap` on
  // sign-in and updated by SSE events thereafter, so subscribing to its
  // BehaviorSubject keeps `subscriptionInfo` and `hasActiveSubscription`
  // current within the session (no reload, no redundant
  // `/api/subscription/status` round-trips).
  useEffect(() => {
    if (!user?.uid) return;

    const subscription = subscriptionService
      .getSubscriptionStatus()
      .subscribe((status) => {
        const next = buildSubscriptionInfo(status);
        if (next) {
          setSubscriptionInfo(next);
          UserBootstrapService.updateCached(user.uid, (current) =>
            current
              ? {
                  ...current,
                  subscriptionInfo: next,
                }
              : current,
          );
        }
      });

    return () => {
      subscription.unsubscribe();
    };
  }, [user?.uid]);

  useEffect(() => {
    // Start recovery timeout - if auth doesn't initialize within the timeout,
    // we assume IndexedDB is stuck (Safari issue) and trigger recovery
    recoveryTimeoutRef.current = setTimeout(() => {
      if (!authInitializedRef.current) {
        recoverFromStuckAuth();
      }
    }, AUTH_INIT_TIMEOUT_MS);

    // Set up auth state listener
    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      // Record consent if user just signed in and consent was stored (from popup auth)
      if (user) {
        const storedConsentAccepted =
          sessionStorage.getItem('consentAccepted') === 'true';
        if (storedConsentAccepted) {
          try {
            const { ConsentManager } = await import(
              '@/features/legal-compliance'
            );
            await ConsentManager.recordInitialConsent(
              user.uid,
              true, // termsAccepted
              true, // privacyAccepted
              true, // isOver18
            );
            sessionStorage.removeItem('consentAccepted');
          } catch (error) {
            console.error('[AuthContext] Failed to record consent:', error);
          }
        }
      }

      setUser(user);
      setLoading(false);

      if (!user) {
        // Clear cached data when user logs out
        setUsername(null);
        setAiQuota(null);
        setSubscriptionInfo(null);
        UserBootstrapService.clear();
      }

      // Mark auth as initialized and clear recovery timeout
      authInitializedRef.current = true;
      if (recoveryTimeoutRef.current) {
        clearTimeout(recoveryTimeoutRef.current);
        recoveryTimeoutRef.current = null;
      }

      // Disconnect SSE when user logs out
      // Note: SSE connection is established in AppContext AFTER user login completes
      if (!user && dataSyncSSE.isConnected()) {
        dataSyncSSE.disconnect();
      }
    });

    return () => {
      unsubscribe();
      // Clear recovery timeout on unmount
      if (recoveryTimeoutRef.current) {
        clearTimeout(recoveryTimeoutRef.current);
        recoveryTimeoutRef.current = null;
      }
      setLoading(true);
      // Disconnect SSE when unmounting
      dataSyncSSE.disconnect();
    };
  }, []);

  // Memoized (R-H1): 19 consumer files re-rendered whenever this provider
  // rendered (aiQuota refresh, subscription refresh) because the value
  // object was a fresh literal each time.
  const value = useMemo(
    () => ({
      user,
      loading,
      username,
      aiQuota,
      subscriptionInfo,
      hasActiveSubscription,
      refreshUsername,
      refreshAiQuota,
    }),
    [
      user,
      loading,
      username,
      aiQuota,
      subscriptionInfo,
      hasActiveSubscription,
      refreshUsername,
      refreshAiQuota,
    ],
  );

  // Always render children with loading state
  // This allows the app to show a loading spinner instead of a blank screen
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};
