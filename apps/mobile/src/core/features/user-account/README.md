# User Account Feature

The user account feature provides authentication and user management functionality for the application. It handles user login, logout, profile management, and subscription services across multiple platforms.

## Overview

This feature is responsible for:
- **Authentication** - Google and Apple sign-in integration
- **User Management** - Profile creation and updates
- **Session Management** - Authentication state tracking
- **Subscription Services** - Premium feature access management
- **Cross-Platform Support** - Web, iOS, and Android compatibility

## Structure

```
src/core/features/user-account/
├── components/
│   ├── AppleSignInButton/        # Apple Sign-In button component
│   │   ├── AppleSignInButton.tsx
│   │   ├── AppleSignInButton.scss
│   │   └── index.ts
│   ├── GoogleSignInButton/       # Google Sign-In button component
│   │   ├── GoogleSignInButton.tsx
│   │   ├── GoogleSignInButton.scss
│   │   └── index.ts
│   ├── PasswordInput.tsx         # Password input with visibility toggle
│   └── SubscriptionManagement/   # Subscription management UI
│       ├── SubscriptionManagement.tsx
│       └── SubscriptionManagement.scss
├── contexts/
│   └── AuthContext.tsx          # Authentication context provider
├── hooks/
│   └── useSubscription.ts       # Subscription management hook
├── pages/
│   ├── AccountPage.tsx          # User account management page
│   ├── AccountPage.scss
│   └── LoginPage.tsx            # Login page with auth providers
├── repositories/
│   ├── ApiUserRepository.ts     # PostgreSQL-backed user repository (via API)
│   └── UserRepository.ts        # User repository interface
└── services/
    ├── AuthService.ts           # Authentication service
    └── SubscriptionService/     # Subscription management service
        ├── CordovaPurchaseTypes.ts
        ├── MockInAppPurchases.ts
        ├── SubscriptionService.ts
        └── types.ts
```

## Key Components

### Authentication Context (AuthContext.tsx)
Provides global authentication state management:

```typescript
interface AuthContextType {
  user: User | null;
  loading: boolean;
}

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (user) => {
      setUser(user);
      setLoading(false);
    });

    return () => unsubscribe();
  }, []);

  return (
    <AuthContext.Provider value={{ user, loading }}>
      {children}
    </AuthContext.Provider>
  );
};
```

### Authentication Service (AuthService.ts)
Handles authentication operations across platforms:

```typescript
export class AuthService {
  static async signInWithGoogle(): Promise<AuthResult> {
    try {
      // 1. Get result from Capacitor plugin
      const result = await FirebaseAuthentication.signInWithGoogle();
      
      if (result.user && result.credential?.idToken) {
        // 2. Create credential from plugin result
        const credential = GoogleAuthProvider.credential(
          result.credential.idToken,
        );
        
        // 3. Sign into main Firebase Auth
        const userCredential = await signInWithCredential(auth, credential);
        
        return { success: true, user: userCredential.user };
      }
      
      return { success: false, error: 'Google sign-in failed' };
    } catch (error: any) {
      return { success: false, error: this.getErrorMessage(error) };
    }
  }

  static async signInWithApple(): Promise<AuthResult> {
    try {
      if (!PlatformService.supportsAppleSignIn()) {
        return { success: false, error: 'Apple Sign-In not configured' };
      }

      const result = await FirebaseAuthentication.signInWithApple();
      
      if (result.user) {
        return { success: true, user: auth.currentUser || undefined };
      }
      
      return { success: false, error: 'Apple sign-in failed' };
    } catch (error: any) {
      return { success: false, error: this.getErrorMessage(error) };
    }
  }

  static async logout(): Promise<void> {
    await signOut(auth);
  }
}
```

### Sign-In Components
Platform-specific sign-in buttons with consistent styling:

#### Google Sign-In Button
```typescript
interface GoogleSignInButtonProps {
  onSuccess?: (user: User) => void;
  onError?: (error: string) => void;
  disabled?: boolean;
}

const GoogleSignInButton: React.FC<GoogleSignInButtonProps> = ({
  onSuccess,
  onError,
  disabled
}) => {
  const handleGoogleSignIn = async () => {
    const result = await AuthService.signInWithGoogle();
    
    if (result.success && result.user) {
      onSuccess?.(result.user);
    } else {
      onError?.(result.error || 'Google sign-in failed');
    }
  };

  return (
    <IonButton
      expand="block"
      fill="outline"
      onClick={handleGoogleSignIn}
      disabled={disabled}
    >
      <IonIcon icon={logoGoogle} slot="start" />
      Sign in with Google
    </IonButton>
  );
};
```

#### Apple Sign-In Button
```typescript
interface AppleSignInButtonProps {
  onSuccess?: (user: User) => void;
  onError?: (error: string) => void;
  disabled?: boolean;
}

const AppleSignInButton: React.FC<AppleSignInButtonProps> = ({
  onSuccess,
  onError,
  disabled
}) => {
  const handleAppleSignIn = async () => {
    const result = await AuthService.signInWithApple();
    
    if (result.success && result.user) {
      onSuccess?.(result.user);
    } else {
      onError?.(result.error || 'Apple sign-in failed');
    }
  };

  return (
    <IonButton
      expand="block"
      fill="solid"
      color="dark"
      onClick={handleAppleSignIn}
      disabled={disabled}
    >
      <IonIcon icon={logoApple} slot="start" />
      Sign in with Apple
    </IonButton>
  );
};
```

## Data Models

### User Model
```typescript
export interface User {
  id: string;        // PostgreSQL UUID
  eml?: string;      // Email address
  nm?: string;       // Display name
  prv?: string;      // Firebase auth provider
  loc?: string;      // User's selected locale (en-US by default)
  in?: Date;         // Last login date/time
  up?: Date;         // Sign up date/time
  x?: boolean;       // Indicates soft delete
  ddt?: Date;        // Deletion date (for soft deletes)
}
```

### Authentication Result
```typescript
export interface AuthResult {
  success: boolean;
  user?: FirebaseUser;
  error?: string;
}
```

## Repository Pattern

### User Repository Interface
```typescript
export interface UserRepository extends Repository<User> {
  createUser(user: User): Promise<void>;
  updateUser(user: User): Promise<void>;
  getUserById(id: string): Promise<User | null>;
  deleteUser(id: string): Promise<void>;
}
```

### API User Repository
PostgreSQL-backed user repository that communicates with the backend API:

```typescript
export class ApiUserRepository implements UserRepository {

  async setUser(fbUser: FirebaseUser): Promise<void> {
    // Call backend login endpoint to create/update user
    const user = await this.request<User>('POST', '/api/users/login');
  }

  async updateProfile(profile: Partial<User>): Promise<void> {
    // Update user profile
    await this.request<User>('PUT', '/api/users/profile', profile);
  }

  async updateSettings(settings: Partial<Settings>): Promise<void> {
    // Update user settings (AI preferences, etc.)
    await this.request<Settings>('PATCH', '/api/users/settings', settings);
  }

  async loadSettings(userId: string): Promise<Settings | null> {
    // Load user settings from backend
    return await this.request<Settings>('GET', '/api/users/settings');
  }

  async hardDelete(): Promise<void> {
    // Permanently delete user account
    await this.request('DELETE', '/api/users/cascade');
  }
}
```

## Subscription Management

### Subscription Service
Multi-platform subscription management with:
- **iOS App Store** - StoreKit integration
- **Google Play Store** - Google Play Billing
- **Web Platform** - Direct subscription handling
- **Mock Support** - Development and testing

```typescript
export class SubscriptionService {
  static async initialize(
    userId: string,
    delegate: SubscriptionManagerDelegate
  ): Promise<void> {
    // Initialize platform-specific subscription service
  }

  static async getSubscriptionStatus(): Promise<SubscriptionInfo> {
    // Get current subscription status
  }

  static async purchaseSubscription(
    productId: string
  ): Promise<SubscriptionResult> {
    // Handle subscription purchase
  }

  static async restoreSubscriptions(): Promise<SubscriptionResult> {
    // Restore previous purchases
  }

  static dispose(): void {
    // Clean up subscription service
  }
}
```

### Subscription Types
```typescript
export interface SubscriptionInfo {
  platform: SubscriptionPlatform;
  status: SubscriptionStatus;
  productId?: string;
  expirationDate?: Date;
  isTrialPeriod?: boolean;
  autoRenewing?: boolean;
}

export enum SubscriptionStatus {
  Unknown = 'unknown',
  Active = 'active',
  Expired = 'expired',
  Cancelled = 'cancelled',
  PendingRenewal = 'pending_renewal'
}

export enum SubscriptionPlatform {
  Unknown = 'unknown',
  iOS = 'ios',
  Android = 'android',
  Web = 'web'
}
```

## Pages

### Login Page
Provides authentication interface with:
- **Multiple Sign-In Options** - Google and Apple
- **Responsive Design** - Mobile and desktop layouts
- **Error Handling** - User-friendly error messages
- **Loading States** - Visual feedback during authentication

### Account Page
User profile management with:
- **Profile Information** - Name, email, preferences
- **Subscription Status** - Current subscription details
- **Account Settings** - Privacy and security options
- **Logout Functionality** - Sign out from all devices

## Platform Integration

### Capacitor Integration
```typescript
import { FirebaseAuthentication } from '@capacitor-firebase/authentication';

// Configure providers
await FirebaseAuthentication.configure({
  providers: ['google.com', 'apple.com'],
  skipNativeAuth: false,
  androidConfig: {
    requestIdToken: true,
    serverClientId: 'your-server-client-id'
  }
});
```

### Firebase Configuration
```typescript
import { initializeApp } from 'firebase/app';
import { getAuth } from 'firebase/auth';

const firebaseConfig = {
  // Your Firebase config
};

const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
```

## Error Handling

### Authentication Errors
```typescript
private static getErrorMessage(error: any): string {
  switch (error.code) {
    case 'auth/network-request-failed':
      return 'Network error';
    case 'auth/popup-closed-by-user':
      return 'Sign-in was cancelled';
    case 'auth/popup-blocked':
      return 'Popup was blocked by your browser';
    case 'auth/too-many-requests':
      return 'Too many failed attempts';
    default:
      return error.message || 'Authentication failed';
  }
}
```

### User-Friendly Messages
- **Network Issues** - "Please check your internet connection"
- **Cancelled Sign-In** - "Sign-in was cancelled"
- **Browser Issues** - "Please allow popups and try again"
- **Rate Limiting** - "Too many attempts, please try again later"

## Security Features

### Authentication Flow
1. **Client-Side Authentication** - Capacitor plugin handles OAuth
2. **Token Exchange** - Exchange OAuth tokens for Firebase tokens
3. **Server Verification** - Firebase Auth validates tokens
4. **Session Management** - Automatic token refresh

### Data Protection
- **Encrypted Storage** - Sensitive data encrypted at rest
- **Token Validation** - Server-side token verification
- **Secure Transmission** - HTTPS for all communications
- **User Privacy** - GDPR and privacy compliance

## Usage

### Using Authentication Context
```typescript
import { useAuth } from '@/core/features/user-account/contexts/AuthContext';

const Component = () => {
  const { user, loading } = useAuth();

  if (loading) {
    return <LoadingSpinner />;
  }

  if (!user) {
    return <LoginPage />;
  }

  return <AuthenticatedContent user={user} />;
};
```

### Implementing Sign-In
```typescript
import { AuthService } from '@/core/features/user-account/services/AuthService';

const handleSignIn = async () => {
  setLoading(true);
  
  const result = await AuthService.signInWithGoogle();
  
  if (result.success) {
    // User signed in successfully
    console.log('Welcome', result.user?.displayName);
  } else {
    // Handle error
    showError(result.error);
  }
  
  setLoading(false);
};
```

## Testing

### Unit Tests
```typescript
describe('AuthService', () => {
  it('should sign in with Google', async () => {
    const mockUser = { uid: '123', email: 'test@example.com' };
    
    jest.spyOn(FirebaseAuthentication, 'signInWithGoogle')
      .mockResolvedValue({ user: mockUser, credential: { idToken: 'token' } });
    
    const result = await AuthService.signInWithGoogle();
    
    expect(result.success).toBe(true);
    expect(result.user).toBeDefined();
  });
});
```

### Integration Tests
```typescript
describe('Authentication Flow', () => {
  it('should update context when user signs in', async () => {
    const { result } = renderHook(() => useAuth(), {
      wrapper: AuthProvider
    });
    
    await act(async () => {
      await AuthService.signInWithGoogle();
    });
    
    expect(result.current.user).toBeDefined();
    expect(result.current.loading).toBe(false);
  });
});
```

## Performance Considerations

### Authentication State
- **Lazy Loading** - Auth components loaded on demand
- **State Persistence** - Authentication state cached
- **Token Refresh** - Automatic token renewal
- **Memory Management** - Proper cleanup of listeners

### Network Optimization
- **Connection Pooling** - Reuse HTTP connections
- **Request Caching** - Cache authentication responses
- **Offline Support** - Graceful offline handling
- **Retry Logic** - Automatic retry on failures

## Migration Guide

### From Other Auth Systems
1. **Update Configuration** - Configure Firebase Auth
2. **Replace Auth Logic** - Use AuthService methods
3. **Update UI Components** - Use provided sign-in buttons
4. **Handle State Changes** - Use AuthContext hook

### Adding New Providers
1. **Configure Provider** - Add to Firebase configuration
2. **Update Service** - Add sign-in method to AuthService
3. **Create Components** - Build provider-specific buttons
4. **Update UI** - Add buttons to login page