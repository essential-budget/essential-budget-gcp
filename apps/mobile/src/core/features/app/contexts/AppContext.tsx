import React, {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  useCallback,
  useMemo,
} from 'react';
import { BudgetTrackerService } from '@/features/budget-tracker/services/BudgetTrackerService';
import { Preferences } from '@capacitor/preferences';
import { isPlatform } from '@ionic/react';
import { useAuth } from '@/core/features/user-account/contexts/AuthContext';
import { ApiBudgetService } from '@/features/budget-tracker/budgets-mgmt/repositories/ApiBudgetService';
import { ApiAccountService } from '@/features/budget-tracker/accounts-mgmt/repositories/ApiAccountService';
import { ApiCategoryService } from '@/features/budget-tracker/categories-mgmt/repositories/ApiCategoryService';
import { ApiItemService } from '@/features/budget-tracker/items-mgmt/repositories/ApiItemService';
import { ApiItemChangeService } from '@/features/budget-tracker/items-mgmt/repositories/ApiItemChangeService';
import { ApiHistoryService } from '@/features/budget-tracker/history/repositories/ApiHistoryService';
import { ApiUserRepository } from '@/core/features/user-account/repositories/ApiUserRepository';
import { ApiErrorRepository } from '@/core/features/error-logging/repositories/ApiErrorRepository';
import { ApiService, SanitizedApiError } from '@/services/api/ApiService';
import { ApiErrorHandler } from '@eb-app/sse-client';
import { useAppToast } from '@/core/hooks/useAppToast';
import { Budget, Settings } from '@my-eb-app/shared/types/budget-tracker';
import {
  SubscriptionInfo,
  SubscriptionStatus,
  buildSubscriptionInfo,
} from '@/core/features/user-account/types/subscription';
import { UserBootstrapService } from '@/core/features/user-account/services/UserBootstrapService';
import { subscriptionService } from '@/core/features/subscription/services/SubscriptionService';
import { dataSyncSSE } from '@/services/DataSyncSSEService';
import { initializeSSESync } from '@/services/api/sse-handlers';
import {
  createErrorLane,
  createIdleLane,
  createLoadingLane,
  createReadyLane,
  isCurrentGeneration,
  startLaneRefresh,
  type StartupLaneState,
} from '../startup/StartupLoadState';

const PREFERENCES_KEYS = {
  THEME: 'budgetAppTheme',
  MENU_OPEN: 'budgetAppMenuOpen',
  SINGLE_TAP_EDIT: 'budgetAppSingleTapEdit',
} as const;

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
  preferences: PreferencesState;
  preferencesActions: PreferencesActions;
  isMobile: boolean;
  isIPhone: boolean;
  isPortrait: boolean;
  selectedBudget: Budget | undefined;
  currency: string;
  budgets: Budget[] | null;
  budgetCreationUsage: { used: number; limit: number } | null;
  subscriptionInfo: SubscriptionInfo | null;
  hasActiveSubscription: boolean;
  canAccessPremiumFeatures: boolean;
  budgetCreationSuccess: BudgetCreationSuccess | null;
  setBudgetCreationSuccess: (success: BudgetCreationSuccess | null) => void;
  settings: Settings | null;
  refreshSettings: () => Promise<void>;
  /** True after PostgreSQL user record is created/verified. Wait for this before making authenticated API calls. */
  isPostgresUserReady: boolean;
  /** @deprecated Use isPostgresUserReady. Kept for compatibility while consumers migrate. */
  isUserSynced: boolean;
  budgetListState: StartupLaneState<Budget[]>;
  retryBudgetList: () => Promise<void>;
  refreshStartupLanes: () => Promise<void>;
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
  const [budgetCreationUsage, setBudgetCreationUsage] = useState<{
    used: number;
    limit: number;
  } | null>(null);
  const [subscriptionInfo, setSubscriptionInfo] =
    useState<SubscriptionInfo | null>(null);
  const [budgetCreationSuccess, setBudgetCreationSuccess] =
    useState<BudgetCreationSuccess | null>(null);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [isPostgresUserReady, setIsPostgresUserReady] = useState(false);
  const [, setBackendUserState] = useState<StartupLaneState<void>>(() =>
    createIdleLane(),
  );
  const [budgetListState, setBudgetListState] = useState<
    StartupLaneState<Budget[]>
  >(() => createIdleLane());
  const [, setBootstrapState] = useState<StartupLaneState<void>>(() =>
    createIdleLane(),
  );
  const startupGenerationRef = useRef(0);
  const startupRefreshInFlightRef = useRef<Promise<void> | null>(null);
  const { present: presentToast } = useAppToast();
  const { user } = useAuth();

  // Service instances - using API services. Memoized (F-L2): these were
  // re-instantiated on every provider render (each preference/budget/
  // subscription state change); BudgetTrackerService.getInstance absorbed
  // them, but the churn was avoidable startup and GC cost.
  const userRepository = useMemo(() => new ApiUserRepository(), []);
  const budgetTrackerService = useMemo(
    () =>
      BudgetTrackerService.getInstance({
        userRepository,
        budgetRepository: new ApiBudgetService(),
        accountRepository: new ApiAccountService(),
        categoryRepository: new ApiCategoryService(),
        itemRepository: new ApiItemService(),
        itemChangeRepository: new ApiItemChangeService(),
        historyRepository: new ApiHistoryService(),
        errorRepository: new ApiErrorRepository(),
        apiService: ApiService.getInstance(),
      }),
    [userRepository],
  );

  // Computed subscription values
  const hasActiveSubscription =
    subscriptionInfo?.status === SubscriptionStatus.Active;
  const canAccessPremiumFeatures = hasActiveSubscription;

  // Function to load user settings
  const refreshSettings = useCallback(async () => {
    if (!user) {
      setSettings(null);
      return;
    }

    try {
      // Don't call setUser here - that triggers a login endpoint
      // Just load the settings directly
      const loadedSettings = await userRepository.loadSettings(user.uid);
      setSettings(loadedSettings);
      UserBootstrapService.updateCached(user.uid, (current) =>
        current
          ? {
              ...current,
              settings: loadedSettings ?? {},
            }
          : current,
      );
    } catch (error) {
      console.error('Failed to load settings:', error);
      setSettings(null);
    }
  }, [user, userRepository]);

  // Function to reset all user-specific state
  const resetUserState = useCallback(
    (generation = startupGenerationRef.current) => {
      setBudgets(null);
      setSelectedBudget(undefined);
      setSubscriptionInfo(null);
      setSettings(null);
      setIsPostgresUserReady(false);
      setBackendUserState(createIdleLane(generation));
      setBudgetListState(createIdleLane(generation));
      setBootstrapState(createIdleLane(generation));
    },
    [],
  );

  const isActiveGeneration = useCallback((generation: number) => {
    return isCurrentGeneration(startupGenerationRef.current, generation);
  }, []);

  const loadBudgetListLane = useCallback(
    async (generation: number, preserveExisting = false) => {
      setBudgetListState((current) =>
        preserveExisting
          ? startLaneRefresh(current, generation)
          : createLoadingLane(generation),
      );

      try {
        const loadedBudgets = await budgetTrackerService.loadBudgetsOrThrow();
        if (!isActiveGeneration(generation)) {
          return;
        }
        setBudgetListState(createReadyLane(generation, loadedBudgets));
      } catch (error) {
        if (!isActiveGeneration(generation)) {
          return;
        }
        setBudgetListState(createErrorLane(generation, error));
      }
    },
    [budgetTrackerService, isActiveGeneration],
  );

  const loadBootstrapLane = useCallback(
    async (
      userId: string,
      generation: number,
      preserveExisting = false,
      forceRefresh = false,
    ) => {
      setBootstrapState((current) =>
        preserveExisting
          ? startLaneRefresh(current, generation)
          : createLoadingLane(generation),
      );

      try {
        const bootstrap = forceRefresh
          ? await UserBootstrapService.refresh(userId)
          : await UserBootstrapService.load(userId);
        if (!isActiveGeneration(generation)) {
          return;
        }

        setSettings(bootstrap.settings);
        setSubscriptionInfo(bootstrap.subscriptionInfo);
        subscriptionService.hydrateFromBootstrap(bootstrap.subscription);
        setBootstrapState(createReadyLane(generation, undefined));
      } catch (error) {
        if (!isActiveGeneration(generation)) {
          return;
        }

        console.error('Failed to load startup bootstrap:', error);
        setSettings(null);
        setSubscriptionInfo(null);
        setBootstrapState(createErrorLane(generation, error));
        subscriptionService.refreshSubscriptionStatus().catch(() => {
          /* already logged by the service */
        });
      }
    },
    [isActiveGeneration],
  );

  const connectRealtimeLane = useCallback(() => {
    if (!dataSyncSSE.isOpenOrConnecting()) {
      initializeSSESync();
      dataSyncSSE.connect();
    }
  }, []);

  const retryBudgetList = useCallback(async () => {
    if (!user || !isPostgresUserReady) {
      return;
    }

    await loadBudgetListLane(startupGenerationRef.current);
  }, [isPostgresUserReady, loadBudgetListLane, user]);

  const refreshStartupLanes = useCallback(async () => {
    if (!user || !isPostgresUserReady) {
      return;
    }

    if (startupRefreshInFlightRef.current) {
      await startupRefreshInFlightRef.current;
      return;
    }

    const generation = startupGenerationRef.current + 1;
    startupGenerationRef.current = generation;

    const refreshPromise = Promise.allSettled([
      loadBudgetListLane(generation, true),
      loadBootstrapLane(user.uid, generation, true, true),
    ]).then(() => undefined);

    startupRefreshInFlightRef.current = refreshPromise;

    try {
      await refreshPromise;
    } finally {
      if (startupRefreshInFlightRef.current === refreshPromise) {
        startupRefreshInFlightRef.current = null;
      }
    }
  }, [isPostgresUserReady, loadBootstrapLane, loadBudgetListLane, user]);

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
              (a, b) => (a.sort ?? 0) - (b.sort ?? 0),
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
      budgetTrackerService.budgetCreationUsage$.subscribe({
        next: (usage) => setBudgetCreationUsage(usage),
      }),
    ];

    return () => {
      subscriptions.forEach((subscription) => subscription.unsubscribe());
    };
  }, [budgetTrackerService]);

  // Handle user login/logout with complete state reset
  useEffect(() => {
    if (!user) {
      startupGenerationRef.current += 1;
      // User logged out - clear user from service and reset all state
      budgetTrackerService.clearUser();
      resetUserState(startupGenerationRef.current);
      return;
    }

    if (
      user.uid === budgetTrackerService.getCurrentUserId() &&
      isPostgresUserReady
    ) {
      return;
    }

    const generation = startupGenerationRef.current + 1;
    startupGenerationRef.current = generation;
    resetUserState(generation);
    setBackendUserState(createLoadingLane(generation));

    const startUserSession = async () => {
      try {
        await budgetTrackerService.ensureUserReady(user);
        if (!isActiveGeneration(generation)) {
          return;
        }

        setBackendUserState(createReadyLane(generation, undefined));
        setIsPostgresUserReady(true);
        connectRealtimeLane();
        void loadBudgetListLane(generation);
        void loadBootstrapLane(user.uid, generation);
      } catch (error) {
        if (!isActiveGeneration(generation)) {
          return;
        }

        setBackendUserState(createErrorLane(generation, error));
        console.error('Error setting user:', JSON.stringify(error, null, 2));

        // Get sanitized error message
        let errorMessage: string;
        if (error instanceof SanitizedApiError) {
          errorMessage = error.message;
        } else {
          const errorHandler = new ApiErrorHandler();
          const sanitized = errorHandler.sanitize(error);
          errorMessage = sanitized.message;
        }

        // Don't show toast for session expired errors - auth flow handles redirect
        if (
          !errorMessage.includes('Session expired') &&
          !errorMessage.includes('AUTH_INVALID')
        ) {
          presentToast({
            message: errorMessage,
            duration: 5000,
            color: 'danger',
          });
        }
      }
    };

    void startUserSession();
  }, [
    budgetTrackerService,
    connectRealtimeLane,
    isActiveGeneration,
    isPostgresUserReady,
    loadBootstrapLane,
    loadBudgetListLane,
    presentToast,
    resetUserState,
    user,
  ]);

  // Keep subscriptionInfo in sync with the canonical subscription state.
  // The web `subscriptionService` is hydrated from `/api/users/bootstrap`
  // on sign-in and updated by SSE events thereafter, so subscribing to its
  // BehaviorSubject means `canAccessPremiumFeatures` reflects cancellation,
  // expiry, and resubscription within the same session without a reload.
  useEffect(() => {
    if (!user) return;

    const subscription = subscriptionService
      .getSubscriptionStatus()
      .subscribe((status) => {
        const next = buildSubscriptionInfo(status);
        if (next) {
          setSubscriptionInfo(next);
        }
      });

    return () => {
      subscription.unsubscribe();
    };
  }, [user]);

  // Platform detection
  useEffect(() => {
    const checkPlatform = () => {
      setIsMobile(checkForMobile());
      setIsIPhone(checkForIPhone());
      setIsPortrait(checkForPortrait());
    };

    // Check initially
    checkPlatform();

    // Debounce resize handler
    let rafId: number;
    const debouncedCheck = () => {
      cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(checkPlatform);
    };
    window.addEventListener('resize', debouncedCheck);
    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', debouncedCheck);
    };
  }, []);

  // Initialize preferences
  useEffect(() => {
    const initPreferences = async () => {
      try {
        const [themeValue, singleTapEditValue] = await Promise.all([
          Preferences.get({ key: PREFERENCES_KEYS.THEME }),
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

  // Both objects are memoized (R-H1): 63 files consume useApp(), and a
  // fresh value object every provider render re-rendered all of them on
  // every store emission (one budget SSE event could do it twice).
  const preferencesActions: PreferencesActions = useMemo(
    () => ({
      toggleTheme,
      setMenuOpen,
      toggleMenu,
      setSingleTapEdit,
    }),
    [toggleTheme, setMenuOpen, toggleMenu, setSingleTapEdit],
  );

  const value = useMemo(
    () => ({
      budgetTrackerService,
      preferences,
      preferencesActions,
      isMobile,
      isIPhone,
      isPortrait,
      selectedBudget,
      currency: selectedBudget?.cur ?? 'USD',
      budgets,
      budgetCreationUsage,
      subscriptionInfo,
      hasActiveSubscription,
      canAccessPremiumFeatures,
      budgetCreationSuccess,
      setBudgetCreationSuccess,
      settings,
      refreshSettings,
      isPostgresUserReady,
      isUserSynced: isPostgresUserReady,
      budgetListState,
      retryBudgetList,
      refreshStartupLanes,
    }),
    [
      budgetTrackerService,
      preferences,
      preferencesActions,
      isMobile,
      isIPhone,
      isPortrait,
      selectedBudget,
      budgets,
      budgetCreationUsage,
      subscriptionInfo,
      hasActiveSubscription,
      canAccessPremiumFeatures,
      budgetCreationSuccess,
      setBudgetCreationSuccess,
      settings,
      refreshSettings,
      isPostgresUserReady,
      budgetListState,
      retryBudgetList,
      refreshStartupLanes,
    ],
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
};

export const useApp = () => {
  const context = useContext(AppContext);
  if (context === undefined) {
    throw new Error('useApp must be used within an AppProvider');
  }
  return context;
};
