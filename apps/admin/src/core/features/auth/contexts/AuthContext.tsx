import React, { createContext, useState, useContext, useEffect } from 'react';
import { User as FirebaseUser } from 'firebase/auth';
import { auth } from '../../../config/firebase-config';

interface AuthContextType {
  user: FirebaseUser | null;
  loading: boolean;
  isAdmin: boolean;
  error: string | null;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType>({
  user: null,
  loading: true,
  isAdmin: false,
  error: null,
  logout: async () => {},
});

// Get admin emails from environment variable
const getAdminEmails = (): string[] => {
  const emails = import.meta.env.VITE_ADMIN_EMAILS || '';
  return emails.split(',').map((email: string) => email.trim().toLowerCase());
};

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<FirebaseUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [isAdmin, setIsAdmin] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const unsubscribe = auth.onAuthStateChanged(async (firebaseUser) => {
      setLoading(true);
      setError(null);

      if (firebaseUser) {
        const userEmail = firebaseUser.email?.toLowerCase();
        const adminEmails = getAdminEmails();

        if (userEmail && adminEmails.includes(userEmail)) {
          setUser(firebaseUser);
          setIsAdmin(true);
        } else {
          // User is not an admin, sign them out
          await auth.signOut();
          setUser(null);
          setIsAdmin(false);
          setError('You are not authorized to access the admin dashboard.');
        }
      } else {
        setUser(null);
        setIsAdmin(false);
      }

      setLoading(false);
    });

    return unsubscribe;
  }, []);

  const logout = async () => {
    try {
      await auth.signOut();
      setUser(null);
      setIsAdmin(false);
      setError(null);
    } catch (error) {
      console.error('Error signing out:', error);
      setError('Failed to sign out. Please try again.');
    }
  };

  const value: AuthContextType = {
    user,
    loading,
    isAdmin,
    error,
    logout,
  };

  return (
    <AuthContext.Provider value={value}>
      {children}
    </AuthContext.Provider>
  );
};

// eslint-disable-next-line react-refresh/only-export-components
export const useAuth = () => {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};