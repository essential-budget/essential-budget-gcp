import React, {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  useCallback,
} from 'react';
import { BudgetTrackerService } from '@/services/BudgetTrackerService';
import { Preferences } from '@capacitor/preferences';
import { isPlatform } from '@ionic/react';
import { useAuth } from '@/contexts/AuthContext';
import { FirestoreUserRepository } from '@/repositories/firestore/FirestoreUserRepository';
import { FirestoreBudgetRepository } from '@/repositories/firestore/FirestoreBudgetRepository';
import { FirestoreAccountRepository } from '@/repositories/firestore/FirestoreAccountRepository';
import { FirestoreCategoryRepository } from '@/repositories/firestore/FirestoreCategoryRepository';
import { FirestoreItemRepository } from '@/repositories/firestore/FirestoreItemRepository';
import { FirestoreItemChangeRepository } from '@/repositories/firestore/FirestoreItemChangeRepository';
import { FirestoreHistoryRepository } from '@/repositories/firestore/FirestoreHistoryRepository';
import { FirestoreErrorRepository } from '@/repositories/firestore/FirestoreErrorRepository';
import { db } from '@/firebase-config';
import { useIonToast } from '@ionic/react';
import { Budget } from '@/types/BudgetsModel';

const PREFERENCES_KEYS = {
  THEME: 'budgetAppTheme',
  MENU_OPEN: 'budgetAppMenuOpen',
} as const;

interface PreferencesState {
  isDark: boolean;
  isMenuOpen: boolean;
  isLoaded: boolean;
}

interface PreferencesActions {
  toggleTheme: () => Promise<void>;
  setMenuOpen: (isOpen: boolean) => Promise<void>;
  toggleMenu: () => Promise<void>;
}

interface AppContextType {
  budgetTrackerService: BudgetTrackerService;
  preferences: PreferencesState;
  preferencesActions: PreferencesActions;
  isMobile: boolean;
  isIPhone: boolean;
  isPortrait: boolean;
  selectedBudget: Budget | undefined;
  currency: string;
  budgets: Budget[] | null;
}

const checkForMobile = () => {
  return isPlatform('mobile');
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
  const [isMobile, setIsMobile] = React.useState(checkForMobile());
  const [isIPhone, setIsIPhone] = React.useState(checkForIPhone());
  const [isPortrait, setIsPortrait] = React.useState(checkForPortrait());
  const [preferences, setPreferences] = useState<PreferencesState>({
    isDark: false,
    isMenuOpen: false,
    isLoaded: false,
  });
  const [selectedBudget, setSelectedBudget] = useState<Budget | undefined>(
    undefined,
  );
  const [budgets, setBudgets] = useState<Budget[] | null>(null);
  const [presentToast] = useIonToast();
  const { user } = useAuth();

  // Create repositories
  const userRepository = new FirestoreUserRepository(db);
  const budgetRepository = new FirestoreBudgetRepository(db);
  const accountRepository = new FirestoreAccountRepository(db);
  const categoryRepository = new FirestoreCategoryRepository(db);
  const itemRepository = new FirestoreItemRepository(
    db,
    accountRepository,
    categoryRepository,
  );
  const itemChangeRepository = new FirestoreItemChangeRepository(db);
  const historyRepository = new FirestoreHistoryRepository(db);
  const errorRepository = new FirestoreErrorRepository(db);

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

  // Subscribe to selectedBudget and budgets
  useEffect(() => {
    const subscriptions = [
      budgetTrackerService.budgets$.subscribe({
        next: (newBudgets) => {
          if (newBudgets) {
            const sortedBudgets = [...newBudgets].sort(
              (a, b) => a.sort - b.sort,
            );
            setBudgets(sortedBudgets);
          }
        },
        error: (error) => {
          console.error('Budget subscription error:', error);
        },
      }),
      budgetTrackerService.selectedBudget$.subscribe({
        next: (b) => setSelectedBudget(b ?? undefined),
        error: (error) =>
          console.error('Selected budget subscription error:', error),
      }),
    ];

    // Single cleanup that handles all subscriptions
    return () => {
      subscriptions.forEach((subscription) => subscription.unsubscribe());
    };
  }, [budgetTrackerService]);

  useEffect(() => {
    const setUser = async () => {
      if (user && user.uid !== budgetTrackerService.getCurrentUserId()) {
        try {
          await budgetTrackerService.setUser(user);
        } catch (error) {
          console.error('Error setting user:', error);
          presentToast({
            message: `Error setting user: ${error instanceof Error ? error.message : 'Unknown error'}`,
            duration: 3000,
            color: 'danger',
          });
        }
      }
    };

    if (user) {
      setUser();
    }
  }, [budgetTrackerService, presentToast, user]);

  useEffect(() => {
    setIsMobile(checkForMobile());
    setIsIPhone(checkForIPhone());

    const checkOrientation = () => {
      setIsPortrait(checkForPortrait());
    };

    // Listen for orientation changes
    window.addEventListener('resize', checkOrientation);

    // Cleanup
    return () => {
      window.removeEventListener('resize', checkOrientation);
    };
  }, []);

  // Initialize preferences
  useEffect(() => {
    const initPreferences = async () => {
      try {
        const [themeValue, menuOpenValue] = await Promise.all([
          Preferences.get({ key: PREFERENCES_KEYS.THEME }),
          Preferences.get({ key: PREFERENCES_KEYS.MENU_OPEN }),
        ]);

        setPreferences({
          isDark: themeValue.value ? JSON.parse(themeValue.value) : false,
          isMenuOpen:
            isMobile && isPortrait
              ? false
              : menuOpenValue.value
                ? JSON.parse(menuOpenValue.value)
                : true,
          isLoaded: true,
        });
      } catch (error) {
        console.error('Error initializing preferences:', error);
        setPreferences({
          isDark: false,
          isMenuOpen: !isMobile || !isPortrait,
          isLoaded: true,
        });
      }
    };

    initPreferences();
  }, [isMobile, isPortrait]);

  // Cleanup budgetService
  useEffect(() => {
    if (!isMounted.current) {
      isMounted.current = true;
      return;
    }

    return () => {
      budgetTrackerService.dispose();
    };
    // We intentionally only want this to run on mount/unmount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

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

  const preferencesActions: PreferencesActions = {
    toggleTheme,
    setMenuOpen,
    toggleMenu,
  };

  const value = {
    budgetTrackerService,
    preferences,
    preferencesActions,
    isMobile,
    isIPhone,
    isPortrait,
    selectedBudget,
    currency: selectedBudget?.cur ?? 'USD',
    budgets,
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
