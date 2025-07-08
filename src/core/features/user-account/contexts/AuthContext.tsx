import { createContext, useContext, useEffect, useState } from 'react';
import { User, onAuthStateChanged } from 'firebase/auth';
import { auth } from '@/core/config/firebase-config';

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
    console.log('>>> AuthContext: Setting up onAuthStateChanged listener');

    const unsubscribe = onAuthStateChanged(auth, (user) => {
      console.log(
        '>>> Auth state changed:',
        user
          ? {
              uid: user.uid,
              email: user.email,
              displayName: user.displayName,
              providerId: user.providerData[0]?.providerId,
            }
          : 'No user',
      );

      console.log('>>> Current platform:', window.location.href);

      setUser(user);
      setLoading(false);

      // Additional debugging
      if (user) {
        console.log('>>> User signed in successfully, should redirect now');
      } else {
        console.log('>>> No user, should show login');
      }
    });

    return () => {
      console.log('>>> AuthContext: Cleaning up auth listener');
      unsubscribe();
      setLoading(true);
    };
  }, []);

  if (loading) {
    console.log('>>> AuthContext: Still loading...');
    return null;
  }

  console.log(
    '>>> AuthContext: Rendering with user:',
    user ? 'SIGNED IN' : 'NOT SIGNED IN',
  );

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
