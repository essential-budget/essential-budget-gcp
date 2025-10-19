import { useEffect, useState, useCallback } from 'react';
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
import TabsContainer from '@/features/budget-tracker/budgets-mgmt/components/TabsContainer';
import LoginPage from '@/core/features/user-account/pages/LoginPage';
import { PlatformIconProvider } from '@/core/features/platform/contexts/PlatformIconContext';
import { ROUTES } from '@/core/features/app/Routes';
import { useFontSize } from '@/core/hooks/useFontSize';
import { DateFormatProvider } from '@/core/contexts/DateFormatContext';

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
// Create ThemeContext
import { createContext, useContext } from 'react';
import { loadLocaleTranslations } from '../../../translations';
import BudgetsPage from '@/features/budget-tracker/budgets-mgmt/pages/BudgetsPage';
import PublicBudgetView from '@/features/budget-tracker/budgets-mgmt/pages/PublicBudgetView';
import DelayedSpinner from '../../components/DelayedSpinner';
import UserSettingsPage from '../user-settings/pages/UserSettingsPage';
import AboutPage from '../about/pages/AboutPage';
import AccountPage from '../user-account/pages/AccountPage';
import { useAppLifecycle } from '@/hooks/useAppLifecycle';
import AIChatPage from '@/features/ai/chat/pages/AIChatPage';
import { ReceiptScannerPage } from '@/features/receipt-scanner/pages/ReceiptScannerPage';
import { PriceInsightsPage } from '@/features/price-intelligence';
import HomePage from '../home/pages/HomePage';

interface ThemeContextType {
  isDark: boolean;
  toggleTheme: () => void;
}

const ThemeContext = createContext<ThemeContextType>({
  isDark: false,
  toggleTheme: () => {},
});

export const useTheme = (): ThemeContextType => useContext(ThemeContext);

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
  console.log(
    '>>> StatusBar: Configuring with both plugins...',
    isDark ? 'dark' : 'light',
  );

  // Check if running on a native platform
  if (!isPlatform('hybrid') || !Capacitor.isPluginAvailable('StatusBar')) {
    console.log('>>> StatusBar: Not running on native platform, skipping');
    return;
  }

  if (!isPlatform('android')) {
    console.log(
      '>>> StatusBar: iOS detected, using standard StatusBar plugin only',
    );

    // On iOS, just use the standard plugin
    try {
      await StatusBar.setStyle({
        style: isDark ? Style.Dark : Style.Light,
      });
      console.log('>>> StatusBar: iOS configuration completed');
    } catch (error) {
      console.error('>>> StatusBar: iOS configuration failed:', error);
    }
    return;
  }

  try {
    // Get device info for debugging
    const deviceInfo = await Device.getInfo();
    console.log('>>> Device info:', deviceInfo);

    // Step 1: Enable edge-to-edge mode (this handles Android 15 properly)
    await EdgeToEdge.enable();
    console.log('>>> StatusBar: Edge-to-edge enabled');

    // Step 2: Set background color using EdgeToEdge plugin
    await EdgeToEdge.setBackgroundColor({
      color: isDark ? '#1a1a1a' : '#ffffff',
    });
    console.log('>>> StatusBar: Background color set via EdgeToEdge plugin');

    // Step 3: Set icon style using official StatusBar plugin
    await StatusBar.setStyle({
      style: isDark ? Style.Dark : Style.Light,
    });
    console.log('>>> StatusBar: Icon style set via StatusBar plugin');

    console.log(
      '>>> StatusBar: Both plugins configuration completed successfully',
    );
  } catch (error) {
    console.error('>>> StatusBar: Configuration failed:', error);
  }
};

// For immediate theme switching without delays
const configureStatusBarImmediate = async (isDark: boolean) => {
  console.log(
    '>>> StatusBar: Immediate theme change...',
    isDark ? 'dark' : 'light',
  );

  // Check if running on a native platform
  if (!isPlatform('hybrid') || !Capacitor.isPluginAvailable('StatusBar')) {
    console.log('>>> StatusBar: Not running on native platform, skipping immediate update');
    return;
  }

  if (!isPlatform('android')) {
    // iOS immediate update
    try {
      await StatusBar.setStyle({
        style: isDark ? Style.Dark : Style.Light,
      });
      console.log('>>> StatusBar: iOS immediate update completed');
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

    console.log('>>> StatusBar: Immediate theme change completed');
  } catch (error) {
    console.error('>>> StatusBar: Immediate theme change failed:', error);
  }
};

const AppContent: React.FC = () => {
  const history = useHistory();
  const { user, loading } = useAuth();
  const {
    budgetTrackerService,
    preferences,
    budgets,
    selectedBudget,
    isMobile,
  } = useApp();

  // Initialize font size accessibility setting
  // This hook automatically applies the user's font size preference from settings
  useFontSize();

  // Handle app lifecycle events to refresh data when app becomes active
  useAppLifecycle();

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
        const hasRedirectConsent = sessionStorage.getItem('consentAccepted') === 'true';

        // Only redirect to login if not in redirect flow
        if (!hasRedirectConsent) {
          history.replace(ROUTES.LOGIN);
        }
      }
    });

    return () => unsubscribe();
  }, [history]);

  // Memoize the BudgetsPage render function to prevent unnecessary re-renders
  const renderBudgetsPage = useCallback(() => {
    return (
      <IonPage>
        <IonContent>
          <BudgetsPage budgets={budgets} selectedBudget={selectedBudget} />
        </IonContent>
      </IonPage>
    );
  }, [budgets, selectedBudget]);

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
          <Route exact path={ROUTES.LOGIN} component={LoginPage} />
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
            render={() => <TabsContainer />}
          />
          <Route exact path={ROUTES.BUDGET_TRACKER}>
            <Redirect to={ROUTES.BUDGET_TRACKER_BUDGETS} />
          </Route>
          <Route exact path={ROUTES.ABOUT} component={AboutPage} />
          <Route exact path={ROUTES.USER_ACCOUNT} component={AccountPage} />
          <Route
            exact
            path={ROUTES.USER_SETTINGS}
            component={UserSettingsPage}
          />
          <PrivateRoute exact path={ROUTES.AI_CHAT} component={AIChatPage} />
          <PrivateRoute
            exact
            path={ROUTES.RECEIPT_SCANNER}
            component={ReceiptScannerPage}
          />
          <PrivateRoute
            exact
            path={ROUTES.PRICE_INSIGHTS}
            component={PriceInsightsPage}
          />
          <Route path="*">
            <Redirect to={ROUTES.BUDGET_TRACKER_BUDGETS} />
          </Route>
        </Switch>
      </div>
    );
  };

  // Always render the same structure to prevent remounting
  return renderPage();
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
