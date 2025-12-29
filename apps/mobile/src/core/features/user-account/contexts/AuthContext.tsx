import { createContext, useContext, useEffect, useState, useRef, useCallback } from 'react';
import { User, onAuthStateChanged } from 'firebase/auth';
import { auth, redirectResultPromise } from '@/core/config/firebase-config';
import { dataSyncSSE } from '@/services/DataSyncSSEService';
import { ApiClient } from '@/services/api/ApiClient';
import { ApiStateManager } from '@/services/api/ApiStateManager';

// Timeout before triggering IndexedDB recovery (Safari auth iframe caching issue)
// 5 seconds is enough for slow connections; stuck state hangs indefinitely
const AUTH_INIT_TIMEOUT_MS = 5000;

export interface AiQuota {
  percentUsed: number;
  usedCents: number;
  limitCents: number;
}

interface AuthContextType {
  user: User | null;
  loading: boolean;
  // Cached user data (fetched once on login, refreshed on demand)
  username: string | null;
  aiQuota: AiQuota | null;
  refreshUsername: () => Promise<void>;
  refreshAiQuota: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType>({
  user: null,
  loading: true,
  username: null,
  aiQuota: null,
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
  console.warn('[AuthContext] Auth initialization stuck, clearing IndexedDB and reloading...');

  try {
    // Get all IndexedDB databases
    if (indexedDB.databases) {
      const databases = await indexedDB.databases();
      const deletePromises = databases
        .filter((db) => db.name?.startsWith('firebase'))
        .map((db) => {
          console.log(`[AuthContext] Deleting IndexedDB: ${db.name}`);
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
  const authInitializedRef = useRef(false);
  const recoveryTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Fetch username from API (called once on login, refreshed after profile edits)
  const refreshUsername = useCallback(async () => {
    try {
      const apiClient = ApiClient.getInstance();
      const response = await apiClient.request<{ username: string | null }>(
        'GET',
        '/api/users/username',
      );
      setUsername(response.username);
    } catch (error) {
      console.debug('[AuthContext] Failed to fetch username:', error);
    }
  }, []);

  // Fetch AI quota from API (called once on login, refreshed after AI operations)
  const refreshAiQuota = useCallback(async () => {
    try {
      const apiClient = ApiClient.getInstance();
      const response = await apiClient.request<AiQuota>(
        'GET',
        '/api/generate/quota',
      );
      setAiQuota(response);
    } catch (error) {
      console.debug('[AuthContext] Failed to fetch AI quota:', error);
    }
  }, []);

  // Subscribe to AI quota refresh events (triggered after icon generation via SSE)
  useEffect(() => {
    const subscription = ApiStateManager.getInstance().aiQuotaRefresh$.subscribe(() => {
      refreshAiQuota();
    });

    return () => {
      subscription.unsubscribe();
    };
  }, [refreshAiQuota]);

  useEffect(() => {
    // Start recovery timeout - if auth doesn't initialize within the timeout,
    // we assume IndexedDB is stuck (Safari issue) and trigger recovery
    recoveryTimeoutRef.current = setTimeout(() => {
      if (!authInitializedRef.current) {
        recoverFromStuckAuth();
      }
    }, AUTH_INIT_TIMEOUT_MS);

    // Handle redirect result BEFORE setting up auth state listener
    const handleInitialAuth = async () => {
      console.log('[AuthContext] Awaiting redirect result from firebase-config...');

      try {
        // Await the redirect result that was captured at module load
        const result = await redirectResultPromise;

        if (result) {
          console.log('[AuthContext] Redirect result found:', result.user.uid);

          // Handle consent recording if it was stored during redirect
          const storedConsentAccepted = sessionStorage.getItem('consentAccepted') === 'true';
          if (storedConsentAccepted) {
            console.log('[AuthContext] Recording consent from redirect...');
            // Import ConsentManager dynamically to avoid circular dependencies
            const { ConsentManager } = await import('@/features/legal-compliance');
            await ConsentManager.recordInitialConsent(
              result.user.uid,
              true, // termsAccepted
              true, // privacyAccepted
              true, // isOver18
            );
            console.log('[AuthContext] Consent recorded successfully');
            sessionStorage.removeItem('consentAccepted');
          }

          // getRedirectResult will trigger onAuthStateChanged with the user
        } else {
          console.log('[AuthContext] No redirect result from promise');
        }
      } catch (error) {
        console.error('[AuthContext] Redirect result error:', error);
      }

      // Now set up the auth state listener
      const unsubscribe = onAuthStateChanged(auth, async (user) => {
        console.log('[AuthContext] Auth state changed:', user ? user.uid : 'null');

        // Record consent if user just signed in and consent was stored
        if (user) {
          const storedConsentAccepted = sessionStorage.getItem('consentAccepted') === 'true';
          if (storedConsentAccepted) {
            console.log('[AuthContext] Recording consent after auth state change...');
            try {
              const { ConsentManager } = await import('@/features/legal-compliance');
              await ConsentManager.recordInitialConsent(
                user.uid,
                true, // termsAccepted
                true, // privacyAccepted
                true, // isOver18
              );
              console.log('[AuthContext] Consent recorded successfully');
              sessionStorage.removeItem('consentAccepted');
            } catch (error) {
              console.error('[AuthContext] Failed to record consent:', error);
            }
          }
        }

        setUser(user);
        setLoading(false);

        // Fetch cached user data when user logs in
        if (user) {
          // Fetch in parallel - these are non-blocking (UI shows cached values when available)
          refreshUsername();
          refreshAiQuota();
        } else {
          // Clear cached data when user logs out
          setUsername(null);
          setAiQuota(null);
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
          // console.log('!!! [SSE] User logged out, disconnecting SSE');
          dataSyncSSE.disconnect();
        }
      });

      return unsubscribe;
    };

    let unsubscribe: (() => void) | undefined;

    handleInitialAuth().then((unsub) => {
      unsubscribe = unsub;
    });

    return () => {
      if (unsubscribe) {
        unsubscribe();
      }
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

  // Always render children with loading state
  // This allows the app to show a loading spinner instead of a blank screen
  return (
    <AuthContext.Provider value={{
      user,
      loading,
      username,
      aiQuota,
      refreshUsername,
      refreshAiQuota,
    }}>
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};
