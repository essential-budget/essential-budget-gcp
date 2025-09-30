import React, {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  useCallback,
} from 'react';
import { BudgetTrackerService } from '@/features/budget-tracker/services/BudgetTrackerService';
import { Preferences } from '@capacitor/preferences';
import { isPlatform } from '@ionic/react';
import { useAuth } from '@/core/features/user-account/contexts/AuthContext';
import { AuthService } from '@/core/features/user-account/services/AuthService';
import { FirestoreBudgetRepository } from '@/features/budget-tracker/budgets-mgmt/repositories/FirestoreBudgetRepository';
import { FirestoreAccountRepository } from '@/features/budget-tracker/accounts-mgmt/repositories/FirestoreAccountRepository';
import { FirestoreCategoryRepository } from '@/features/budget-tracker/categories-mgmt/repositories/FirestoreCategoryRepository';
import { FirestoreItemRepository } from '@/features/budget-tracker/items-mgmt/repositories/FirestoreItemRepository';
import { FirestoreItemChangeRepository } from '@/features/budget-tracker/items-mgmt/repositories/FirestoreItemChangeRepository';
import { FirestoreHistoryRepository } from '@/features/budget-tracker/history/repositories/FirestoreHistoryRepository';
import { FirestoreErrorRepository } from '@/core/features/error-logging/repositories/FirestoreErrorRepository';
import { db } from '@/core/config/firebase-config';
import { doc, getDoc, collection, Firestore } from 'firebase/firestore';
import { useIonToast } from '@ionic/react';
import { Budget } from '@my-eb-app/shared/types/budget-tracker';
import {
  SubscriptionInfo,
  SubscriptionStatus,
  SubscriptionPlatform,
  SubscriptionManagerDelegate,
} from '@/core/features/user-account/services/SubscriptionService/types';
import { SubscriptionService } from '@/core/features/user-account/services/SubscriptionService/SubscriptionService';
import { FirestoreUserRepository } from '../../user-account/repositories/FirestoreUserRepository';
import { ApiBudgetAdapter } from '@/services/api/adapters/ApiBudgetAdapter';
// TODO: Import other adapters when created
// import { ApiAccountAdapter } from '@/services/api/adapters/ApiAccountAdapter';
// import { ApiCategoryAdapter } from '@/services/api/adapters/ApiCategoryAdapter';
// import { ApiItemAdapter } from '@/services/api/adapters/ApiItemAdapter';

const PREFERENCES_KEYS = {
  THEME: 'budgetAppTheme',
  MENU_OPEN: 'budgetAppMenuOpen',
  SINGLE_TAP_EDIT: 'budgetAppSingleTapEdit',
} as const;

// Feature flag to switch between Firestore and API repositories
const USE_API = import.meta.env.VITE_USE_API === 'true';

interface PreferencesState {
  isDark: boolean;
  isMenuOpen: boolean;
  singleTapEdit: boolean;
  isLoaded: boolean;
}

interface PreferencesActions {
  toggleTheme: () => Promise<void>;
  setMenuOpen: (isOpen: boolean) => Promise<void>;
  toggleMenu: () => Promise<void>;
  setSingleTapEdit: (enabled: boolean) => Promise<void>;
}

interface BudgetCreationSuccess {
  budgetName: string;
  itemCount: number;
  categoryCount: number;
  accountCount: number;
  budgetId: string;
}

interface AppContextType {
  budgetTrackerService: BudgetTrackerService;
  firestore: Firestore;
  preferences: PreferencesState;
  preferencesActions: PreferencesActions;
  isMobile: boolean;
  isIPhone: boolean;
  isPortrait: boolean;
  selectedBudget: Budget | undefined;
  currency: string;
  budgets: Budget[] | null;
  subscriptionInfo: SubscriptionInfo | null;
  hasActiveSubscription: boolean;
  canAccessPremiumFeatures: boolean;
  budgetCreationSuccess: BudgetCreationSuccess | null;
  setBudgetCreationSuccess: (success: BudgetCreationSuccess | null) => void;
}

const checkForMobile = () => {
  // Check if it's a real mobile device OR if the browser width is mobile-sized
  return (
    isPlatform('mobile') || isPlatform('mobileweb') || window.innerWidth <= 768
  );
};

const checkForIPhone = () => {
  return isPlatform('ios');
};

const checkForPortrait = () => {
  return window.matchMedia('(orientation: portrait)').matches;
};

const AppContext = createContext<AppContextType | undefined>(undefined);

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => {
  const isMounted = useRef(false);
  const [isMobile, setIsMobile] = useState(checkForMobile());
  const [isIPhone, setIsIPhone] = useState(checkForIPhone());
  const [isPortrait, setIsPortrait] = useState(checkForPortrait());
  const [preferences, setPreferences] = useState<PreferencesState>({
    isDark: false,
    isMenuOpen: false,
    singleTapEdit: false,
    isLoaded: false,
  });
  const [selectedBudget, setSelectedBudget] = useState<Budget | undefined>(
    undefined,
  );
  const [budgets, setBudgets] = useState<Budget[] | null>(null);
  const [subscriptionInfo, setSubscriptionInfo] =
    useState<SubscriptionInfo | null>(null);
  const [budgetCreationSuccess, setBudgetCreationSuccess] =
    useState<BudgetCreationSuccess | null>(null);
  const [presentToast] = useIonToast();
  const { user } = useAuth();

  // Repository instances - use API or Firestore based on feature flag
  const userRepository = new FirestoreUserRepository(db); // User stays Firestore for now
  const budgetRepository = USE_API
    ? new ApiBudgetAdapter()
    : new FirestoreBudgetRepository(db);
  // For now, use Firestore for other repositories until adapters are created
  const accountRepository = new FirestoreAccountRepository(db);
  const categoryRepository = new FirestoreCategoryRepository(db);
  const itemRepository = new FirestoreItemRepository(
    db,
    accountRepository,
    categoryRepository,
  );
  const itemChangeRepository = new FirestoreItemChangeRepository(db); // Changes stay Firestore for now
  const historyRepository = new FirestoreHistoryRepository(db); // History stays Firestore for now
  const errorRepository = new FirestoreErrorRepository(db); // Errors stay Firestore for now

  // Log which repositories are being used
  useEffect(() => {
    console.log(
      `[AppContext] Using ${USE_API ? 'API' : 'Firestore'} repositories`,
    );
  }, []);

  const budgetTrackerService = BudgetTrackerService.getInstance({
    userRepository,
    budgetRepository,
    accountRepository,
    categoryRepository,
    itemRepository,
    itemChangeRepository,
    historyRepository,
    errorRepository,
    firestore: db,
  });

  // Computed subscription values
  const hasActiveSubscription =
    subscriptionInfo?.status === SubscriptionStatus.Active;
  const canAccessPremiumFeatures =
    hasActiveSubscription ||
    subscriptionInfo?.platform === SubscriptionPlatform.Web;

  // Subscription delegate for handling subscription events
  const subscriptionDelegate: SubscriptionManagerDelegate = {
    onSubscriptionStatusChanged: (info: SubscriptionInfo) => {
      setSubscriptionInfo(info);
    },
  };

  // Function to reset all user-specific state
  const resetUserState = useCallback(() => {
    console.log('Resetting all user state to loading states');
    setBudgets(null);
    setSelectedBudget(undefined);
    setSubscriptionInfo(null);
    // Add any other user-specific state resets here as needed
  }, []);

  // Subscribe to budgets and selectedBudget changes
  useEffect(() => {
    const subscriptions = [
      budgetTrackerService.budgets$.subscribe({
        next: (newBudgets) => {
          // Handle all possible values: null, [], or actual budgets
          if (newBudgets === null) {
            setBudgets(null); // Loading state
          } else {
            const sortedBudgets = [...newBudgets].sort(
              (a, b) => a.sort - b.sort,
            );
            setBudgets(sortedBudgets);
          }
        },
        error: (error) => {
          console.error('Budget subscription error:', error);
          // On error, set to null to show loading state
          setBudgets(null);
        },
      }),
      budgetTrackerService.selectedBudget$.subscribe({
        next: (b) => setSelectedBudget(b ?? undefined),
        error: (error) =>
          console.error('Selected budget subscription error:', error),
      }),
    ];

    return () => {
      subscriptions.forEach((subscription) => subscription.unsubscribe());
    };
  }, [budgetTrackerService]);

  // Handle user login/logout with complete state reset
  useEffect(() => {
    const setUser = async () => {
      if (user) {
        try {
          // Check if user is deleted before proceeding
          const userDoc = await getDoc(doc(collection(db, 'users'), user.uid));
          if (userDoc.exists() && userDoc.data()?.x === true) {
            // User account is deleted, logout immediately
            await AuthService.logout();
            presentToast({
              message:
                'Your account is being permanently deleted. To create a new account, you may need to wait up to 24 hours.',
              duration: 5000,
              color: 'warning',
            });
            return;
          }

          // Only proceed with user setup if user is not deleted and is a new user
          if (user.uid !== budgetTrackerService.getCurrentUserId()) {
            // IMMEDIATELY reset all state to loading states when user changes
            resetUserState();

            console.log('Setting user in BudgetTrackerService:', user.uid);
            await budgetTrackerService.setUser(user);
            console.log('User set successfully');

            // Initialize subscription service
            try {
              await SubscriptionService.initialize(
                db,
                user.uid,
                subscriptionDelegate,
              );
              const subscriptionStatus =
                await SubscriptionService.getSubscriptionStatus();
              setSubscriptionInfo(subscriptionStatus);
            } catch (error) {
              console.error(
                'Failed to initialize subscription service:',
                error,
              );
            }
          }
        } catch (error) {
          console.error('Error setting user:', JSON.stringify(error, null, 2));
          presentToast({
            message: `Error setting user: ${
              error instanceof Error ? error.message : 'Unknown error'
            }`,
            duration: 3000,
            color: 'danger',
          });
        }
      }
    };

    if (user) {
      setUser();
    } else {
      // User logged out - clear user from service and reset all state
      budgetTrackerService.clearUser();
      SubscriptionService.dispose();
      resetUserState();
    }
  }, [
    budgetTrackerService,
    presentToast,
    user,
    resetUserState,
    subscriptionDelegate,
  ]);

  // Platform detection
  useEffect(() => {
    const checkPlatform = () => {
      setIsMobile(checkForMobile());
      setIsIPhone(checkForIPhone());
      setIsPortrait(checkForPortrait());
    };

    // Check initially
    checkPlatform();

    // Check on resize
    window.addEventListener('resize', checkPlatform);
    return () => {
      window.removeEventListener('resize', checkPlatform);
    };
  }, []);

  // Initialize preferences
  useEffect(() => {
    const initPreferences = async () => {
      try {
        const [themeValue, menuOpenValue, singleTapEditValue] =
          await Promise.all([
            Preferences.get({ key: PREFERENCES_KEYS.THEME }),
            Preferences.get({ key: PREFERENCES_KEYS.MENU_OPEN }),
            Preferences.get({ key: PREFERENCES_KEYS.SINGLE_TAP_EDIT }),
          ]);

        setPreferences({
          isDark: themeValue.value ? JSON.parse(themeValue.value) : false,
          isMenuOpen: false, // Always start with menu closed
          singleTapEdit: singleTapEditValue.value
            ? JSON.parse(singleTapEditValue.value)
            : false,
          isLoaded: true,
        });
      } catch (error) {
        console.error('Error initializing preferences:', error);
        setPreferences({
          isDark: false,
          isMenuOpen: false, // Always default to closed
          singleTapEdit: false,
          isLoaded: true,
        });
      }
    };

    initPreferences();
  }, [isMobile, isPortrait]);

  // Cleanup on unmount
  useEffect(() => {
    if (!isMounted.current) {
      isMounted.current = true;
      return;
    }

    return () => {
      budgetTrackerService.dispose();
    };
  }, [budgetTrackerService]);

  // Preference actions
  const toggleTheme = useCallback(async () => {
    try {
      const newValue = !preferences.isDark;
      await Preferences.set({
        key: PREFERENCES_KEYS.THEME,
        value: JSON.stringify(newValue),
      });
      setPreferences((prev) => ({ ...prev, isDark: newValue }));
    } catch (error) {
      console.error('Error toggling theme:', error);
    }
  }, [preferences.isDark]);

  const setMenuOpen = useCallback(async (isOpen: boolean) => {
    try {
      await Preferences.set({
        key: PREFERENCES_KEYS.MENU_OPEN,
        value: JSON.stringify(isOpen),
      });
      setPreferences((prev) => ({ ...prev, isMenuOpen: isOpen }));
    } catch (error) {
      console.error('Error setting menu state:', error);
    }
  }, []);

  const toggleMenu = useCallback(async () => {
    try {
      const newValue = !preferences.isMenuOpen;
      await Preferences.set({
        key: PREFERENCES_KEYS.MENU_OPEN,
        value: JSON.stringify(newValue),
      });
      setPreferences((prev) => ({ ...prev, isMenuOpen: newValue }));
    } catch (error) {
      console.error('Error toggling menu:', error);
    }
  }, [preferences.isMenuOpen]);

  const setSingleTapEdit = useCallback(async (enabled: boolean) => {
    try {
      await Preferences.set({
        key: PREFERENCES_KEYS.SINGLE_TAP_EDIT,
        value: JSON.stringify(enabled),
      });
      setPreferences((prev) => ({ ...prev, singleTapEdit: enabled }));
    } catch (error) {
      console.error('Error setting single-tap edit:', error);
    }
  }, []);

  const preferencesActions: PreferencesActions = {
    toggleTheme,
    setMenuOpen,
    toggleMenu,
    setSingleTapEdit,
  };

  const value = {
    budgetTrackerService,
    firestore: db,
    preferences,
    preferencesActions,
    isMobile,
    isIPhone,
    isPortrait,
    selectedBudget,
    currency: selectedBudget?.cur ?? 'USD',
    budgets,
    subscriptionInfo,
    hasActiveSubscription,
    canAccessPremiumFeatures,
    budgetCreationSuccess,
    setBudgetCreationSuccess,
  };

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
};

export const useApp = () => {
  const context = useContext(AppContext);
  if (context === undefined) {
    throw new Error('useApp must be used within an AppProvider');
  }
  return context;
};
