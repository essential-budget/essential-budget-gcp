import { useEffect, useState, useCallback, lazy, Suspense } from 'react';
import { Redirect, Route, useHistory, Switch } from 'react-router-dom';
import {
  IonApp,
  setupIonicReact,
  IonPage,
  IonContent,
  isPlatform,
} from '@ionic/react';
import { IonReactRouter } from '@ionic/react-router';
import { onAuthStateChanged } from 'firebase/auth';
import { Preferences } from '@capacitor/preferences';
import { StatusBar, Style } from '@capacitor/status-bar';
import { EdgeToEdge } from '@capawesome/capacitor-android-edge-to-edge-support';
import { Capacitor } from '@capacitor/core';
// Configure status bar for mobile platforms with dynamic theming
import { Device } from '@capacitor/device';
import { auth } from '@/core/config/firebase-config';
import {
  AuthProvider,
  useAuth,
} from '@/core/features/user-account/contexts/AuthContext';
import { AppProvider, useApp } from '@/core/features/app/contexts/AppContext';
// Initialize subscription service early to check status on app load
import { subscriptionService } from '@/core/features/subscription/services/SubscriptionService';
import PrivateRoute from '@/core/route-guards/PrivateRoute';
// Eager load: Login and PublicBudgetView only (no dependency on AppContext)
import LoginPage from '@/core/features/user-account/pages/LoginPage';
import PublicBudgetView from '@/features/budget-tracker/budgets-mgmt/pages/PublicBudgetView';
import { PlatformIconProvider } from '@/core/features/platform/contexts/PlatformIconContext';
import { ROUTES } from '@/core/features/app/Routes';
import { useFontSize } from '@/core/hooks/useFontSize';
import { DateFormatProvider } from '@/core/contexts/DateFormatContext';

// Lazy load: Pages loaded after auth (use AppContext, loaded on demand)
const BudgetsPage = lazy(
  () => import('@/features/budget-tracker/budgets-mgmt/pages/BudgetsPage'),
);
const TabsContainer = lazy(
  () =>
    import('@/features/budget-tracker/budgets-mgmt/components/TabsContainer'),
);
const UserSettingsPage = lazy(
  () => import('../user-settings/pages/UserSettingsPage'),
);
const AboutPage = lazy(() => import('../about/pages/AboutPage'));
const AccountPage = lazy(() => import('../user-account/pages/AccountPage'));
// Receipt Scanner and Price Intelligence (ON HOLD)
// const ReceiptScannerPage = lazy(() => import('@/features/receipt-scanner/pages/ReceiptScannerPage').then(m => ({ default: m.ReceiptScannerPage })));
// const PriceInsightsPage = lazy(() => import('@/features/price-intelligence').then(m => ({ default: m.PriceInsightsPage })));
const HomePage = lazy(() => import('../home/pages/HomePage'));

/* Core CSS required for Ionic components to work properly */
import '@ionic/react/css/core.css';
/* Basic CSS for apps built with Ionic */
import '@ionic/react/css/normalize.css';
import '@ionic/react/css/structure.css';
import '@ionic/react/css/typography.css';
/* Optional CSS utils that can be commented out */
import '@ionic/react/css/padding.css';
import '@ionic/react/css/float-elements.css';
import '@ionic/react/css/text-alignment.css';
import '@ionic/react/css/text-transformation.css';
import '@ionic/react/css/flex-utils.css';
import '@ionic/react/css/display.css';
/* Ionic Dark Mode */
import '@ionic/react/css/palettes/dark.class.css';
/* Theme variables */
import '../../../theme/variables.scss';
import { loadLocaleTranslations } from '../../../translations';
import DelayedSpinner from '../../components/DelayedSpinner';
import { useAppLifecycle } from '@/hooks/useAppLifecycle';
import { useConnectionManager } from '@/hooks/useConnectionManager';
import { ThemeContext } from '@/core/contexts/ThemeContext';
import { startVersionChecking } from '@/core/utils/VersionUtils';
import { ConnectionToast } from '../../components/ConnectionToast';
import { dataSyncSSE } from '@/services/DataSyncSSEService';

setupIonicReact();

// Force subscription service initialization to check status on app load
// The service constructor sets up auth listener that checks subscription on login
console.log('[App] Initializing subscription service');
void subscriptionService;

const THEME_PREFERENCE_KEY = 'budgetAppTheme';

const getInitialTheme = async (): Promise<boolean> => {
  try {
    const { value } = await Preferences.get({ key: THEME_PREFERENCE_KEY });
    return value ? JSON.parse(value) : false;
  } catch (error) {
    console.error('Error reading theme preference:', error);
    return false;
  }
};

// Enhanced status bar configuration using both EdgeToEdge and StatusBar plugins
const configureStatusBar = async (isDark: boolean) => {
  // Check if running on a native platform
  if (!isPlatform('hybrid') || !Capacitor.isPluginAvailable('StatusBar')) {
    return;
  }

  if (!isPlatform('android')) {
    // On iOS, just use the standard plugin
    try {
      await StatusBar.setStyle({
        style: isDark ? Style.Dark : Style.Light,
      });
    } catch (error) {
      console.error('StatusBar: iOS configuration failed:', error);
    }
    return;
  }

  try {
    // Get device info for debugging
    // const deviceInfo = await Device.getInfo();
    // console.log('>>> Device info:', deviceInfo);

    // Step 1: Enable edge-to-edge mode (this handles Android 15 properly)
    await EdgeToEdge.enable();
    // console.log('>>> StatusBar: Edge-to-edge enabled');

    // Step 2: Set background color using EdgeToEdge plugin
    await EdgeToEdge.setBackgroundColor({
      color: isDark ? '#1a1a1a' : '#ffffff',
    });
    // console.log('>>> StatusBar: Background color set via EdgeToEdge plugin');

    // Step 3: Set icon style using official StatusBar plugin
    await StatusBar.setStyle({
      style: isDark ? Style.Dark : Style.Light,
    });
  } catch (error) {
    console.error('>>> StatusBar: Configuration failed:', error);
  }
};

// For immediate theme switching without delays
const configureStatusBarImmediate = async (isDark: boolean) => {
  // Check if running on a native platform
  if (!isPlatform('hybrid') || !Capacitor.isPluginAvailable('StatusBar')) {
    return;
  }

  if (!isPlatform('android')) {
    // iOS immediate update
    try {
      await StatusBar.setStyle({
        style: isDark ? Style.Dark : Style.Light,
      });
    } catch (error) {
      console.error('>>> StatusBar: iOS immediate update failed:', error);
    }
    return;
  }

  try {
    // Android immediate updates using both plugins
    await EdgeToEdge.setBackgroundColor({
      color: isDark ? '#1a1a1a' : '#ffffff',
    });

    await StatusBar.setStyle({
      style: isDark ? Style.Dark : Style.Light,
    });
  } catch (error) {
    console.error('>>> StatusBar: Immediate theme change failed:', error);
  }
};

const AppContent: React.FC = () => {
  const history = useHistory();
  const { user, loading } = useAuth();
  const { budgetTrackerService } = useApp();

  // Initialize font size accessibility setting
  // This hook automatically applies the user's font size preference from settings
  useFontSize();

  // Handle app lifecycle events to refresh data when app becomes active
  useAppLifecycle();

  // Handle connection management (tab visibility + inactivity detection)
  useConnectionManager();

  // Connection toast state management
  const [showConnectionToast, setShowConnectionToast] = useState(false);
  const [connectionInfo, setConnectionInfo] = useState({
    disconnectedSince: null as Date | null,
    attemptCount: 0,
  });

  // Subscribe to connection state events for toast
  useEffect(() => {
    const unsubscribe = dataSyncSSE.subscribe('system.connection-state', (data: any) => {
      if (data.state === 'reconnecting-notify') {
        setShowConnectionToast(true);
        setConnectionInfo({
          disconnectedSince: data.disconnectedSince,
          attemptCount: data.attemptCount,
        });
      } else if (data.state === 'connected') {
        setShowConnectionToast(false);
      }
    });

    return unsubscribe;
  }, []);

  // The subscription service already checks status on auth state change
  // No need to duplicate the call here

  // Load translations when user changes
  useEffect(() => {
    if (!user) return;

    // Get user document to access loc field
    const subscription = budgetTrackerService.user$.subscribe({
      next: (userData) => {
        // Use user's locale preference or default to en-US
        const userLocale = userData?.loc || 'en-US';
        loadLocaleTranslations(userLocale).catch(console.error);
      },
      error: (error) => {
        console.error('Error loading user data:', error);
        // Fallback to en-US if there's an error
        loadLocaleTranslations('en-US').catch(console.error);
      },
    });

    return () => subscription.unsubscribe();
  }, [user, budgetTrackerService]);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (user) => {
      if (!user) {
        // Don't redirect if we might be processing a redirect result
        // Check if consent was stored (indicates redirect in progress)
        const hasRedirectConsent =
          sessionStorage.getItem('consentAccepted') === 'true';

        // Only redirect to login if not in redirect flow and not already on login page
        if (!hasRedirectConsent && history.location.pathname !== ROUTES.LOGIN) {
          history.replace(ROUTES.LOGIN);
        }
      }
      // Note: We don't need to handle authenticated user on login page here
      // The Route render function intercepts the login route and redirects if user exists
    });

    return () => unsubscribe();
  }, [history]);

  // Memoize the BudgetsPage render function to prevent unnecessary re-renders
  const renderBudgetsPage = useCallback(() => {
    return (
      <IonPage>
        <IonContent
          fullscreen
          style={{ '--padding-top': '0', '--padding-bottom': '0' }}
        >
          <Suspense fallback={<DelayedSpinner delay={0} />}>
            <BudgetsPage />
          </Suspense>
        </IonContent>
      </IonPage>
    );
  }, []);

  if (loading) {
    return (
      <IonPage>
        <IonContent>
          <DelayedSpinner delay={0} />
        </IonContent>
      </IonPage>
    );
  }

  const renderPage = () => {
    return (
      <div id="main-content">
        <Switch>
          {/* Intercept login route: if user is authenticated, redirect to budgets immediately */}
          <Route
            exact
            path={ROUTES.LOGIN}
            render={() => {
              if (user) {
                console.log(
                  '[App] Intercepting login route - user authenticated, redirecting to budgets',
                );
                return <Redirect to={ROUTES.BUDGET_TRACKER_BUDGETS} />;
              }
              return <LoginPage />;
            }}
          />
          <Route
            exact
            path={ROUTES.BUDGET_TRACKER_PUBLIC_BUDGET}
            component={PublicBudgetView}
          />
          {/* <PrivateRoute exact path={ROUTES.HOME} component={HomePage} /> */}
          <PrivateRoute
            exact
            path={ROUTES.BUDGET_TRACKER_BUDGETS}
            render={renderBudgetsPage}
          />
          <Route
            path={ROUTES.BUDGET_TRACKER_TABS}
            render={() => (
              <Suspense fallback={<DelayedSpinner delay={0} />}>
                <TabsContainer />
              </Suspense>
            )}
          />
          <Route exact path={ROUTES.BUDGET_TRACKER}>
            <Redirect to={ROUTES.BUDGET_TRACKER_BUDGETS} />
          </Route>
          <Route
            exact
            path={ROUTES.ABOUT}
            render={() => (
              <Suspense fallback={<DelayedSpinner delay={0} />}>
                <AboutPage />
              </Suspense>
            )}
          />
          <Route
            exact
            path={ROUTES.USER_ACCOUNT}
            render={() => (
              <Suspense fallback={<DelayedSpinner delay={0} />}>
                <AccountPage />
              </Suspense>
            )}
          />
          <Route
            exact
            path={ROUTES.USER_SETTINGS}
            render={() => (
              <Suspense fallback={<DelayedSpinner delay={0} />}>
                <UserSettingsPage />
              </Suspense>
            )}
          />
          {/* Receipt Scanner and Price Intelligence (ON HOLD) */}
          {/* <PrivateRoute
            exact
            path={ROUTES.RECEIPT_SCANNER}
            render={() => (
              <Suspense fallback={<DelayedSpinner delay={0} />}>
                <ReceiptScannerPage />
              </Suspense>
            )}
          />
          <PrivateRoute
            exact
            path={ROUTES.PRICE_INSIGHTS}
            render={() => (
              <Suspense fallback={<DelayedSpinner delay={0} />}>
                <PriceInsightsPage />
              </Suspense>
            )}
          /> */}
          <Route path="*">
            <Redirect to={ROUTES.BUDGET_TRACKER_BUDGETS} />
          </Route>
        </Switch>
      </div>
    );
  };

  // Always render the same structure to prevent remounting
  return (
    <>
      {renderPage()}
      {/* Connection status toast */}
      <ConnectionToast
        isOpen={showConnectionToast}
        disconnectedSince={connectionInfo.disconnectedSince}
        attemptCount={connectionInfo.attemptCount}
        onRetry={() => dataSyncSSE.connect()}
        onRefresh={() => window.location.reload()}
        onDismiss={() => setShowConnectionToast(false)}
      />
    </>
  );
};

const App: React.FC = () => {
  // Initialize theme state with loading
  const [isDark, setIsDark] = useState<boolean | null>(null);

  // Initialize theme on mount
  useEffect(() => {
    getInitialTheme().then(setIsDark);
  }, []);

  useEffect(() => {
    // Only save theme if it's been initialized
    if (isDark !== null) {
      // Apply theme class to html element to sync with index.html
      if (isDark) {
        document.documentElement.classList.add('ion-palette-dark');
      } else {
        document.documentElement.classList.remove('ion-palette-dark');
      }

      const saveTheme = async () => {
        try {
          await Preferences.set({
            key: THEME_PREFERENCE_KEY,
            value: JSON.stringify(isDark),
          });

          // Configure status bar when theme changes (comprehensive)
          await configureStatusBar(isDark);
        } catch (error) {
          console.error('Error saving theme preference:', error);
        }
      };

      saveTheme();
    }
  }, [isDark]);

  // Configure status bar on app initialization
  useEffect(() => {
    if (isDark !== null) {
      configureStatusBar(isDark);
    }
  }, [isDark]);

  // Start version checking on app initialization (web only)
  useEffect(() => {
    if (!isPlatform('hybrid')) {
      startVersionChecking();
    }
  }, []);

  // Enhanced toggle theme function with immediate status bar updates
  const toggleTheme = async () => {
    console.log('>>> App: Theme toggle requested');

    const newTheme = !isDark;

    // Apply theme change immediately to DOM
    setIsDark(newTheme);

    // Configure status bar immediately (no delay) for instant visual feedback
    if (isPlatform('hybrid')) {
      await configureStatusBarImmediate(newTheme);
    }

    console.log(
      '>>> App: Theme toggle completed to:',
      newTheme ? 'dark' : 'light',
    );
  };

  // Don't render until theme is initialized
  if (isDark === null) {
    return null;
  }

  const darkClasses = isDark ? ['dark', 'ion-palette-dark'] : [];

  return (
    <IonApp className={darkClasses.join(' ')}>
      <ThemeContext.Provider value={{ isDark, toggleTheme }}>
        <DateFormatProvider>
          <PlatformIconProvider>
            <AuthProvider>
              <AppProvider>
                <IonReactRouter>
                  <AppContent />
                  <div id="portal-root" className={darkClasses.join(' ')} />
                </IonReactRouter>
              </AppProvider>
            </AuthProvider>
          </PlatformIconProvider>
        </DateFormatProvider>
      </ThemeContext.Provider>
    </IonApp>
  );
};

export default App;
