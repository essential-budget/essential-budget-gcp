import { createContext, useContext, useEffect, useState } from 'react';
import { User, onAuthStateChanged } from 'firebase/auth';
import { auth, redirectResultPromise } from '@/core/config/firebase-config';
import { dataSyncSSE } from '@/services/DataSyncSSEService';

interface AuthContextType {
  user: User | null;
  loading: boolean;
}

const AuthContext = createContext<AuthContextType>({
  user: null,
  loading: true,
});

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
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

        // Connect to SSE when user logs in
        if (user && !dataSyncSSE.isConnected()) {
          // console.log('!!! [SSE] User logged in, establishing SSE connection');
          await dataSyncSSE.connect();
        } else if (!user && dataSyncSSE.isConnected()) {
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
      setLoading(true);
      // Disconnect SSE when unmounting
      dataSyncSSE.disconnect();
    };
  }, []);

  if (loading) {
    return null;
  }

  return (
    <AuthContext.Provider value={{ user, loading }}>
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
