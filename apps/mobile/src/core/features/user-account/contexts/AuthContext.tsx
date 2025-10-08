import { createContext, useContext, useEffect, useState } from 'react';
import { User, onAuthStateChanged } from 'firebase/auth';
import { auth } from '@/core/config/firebase-config';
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
    const unsubscribe = onAuthStateChanged(auth, async (user) => {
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

    return () => {
      unsubscribe();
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
