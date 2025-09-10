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
import PrivateRoute from '@/core/route-guards/PrivateRoute';
import TabsContainer from '@/features/budget-tracker/budgets-mgmt/components/TabsContainer';
import LoginPage from '@/core/features/user-account/pages/LoginPage';
import DraggableSplitPane from '@/core/features/app/components/DraggableSplitPane';
import { PlatformIconProvider } from '@/core/features/platform/contexts/PlatformIconContext';
import SideMenu from '@/core/features/app/components/SideMenu';
import { ROUTES } from '@/core/features/app/Routes';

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
import BudgetCreatePage from '@/features/budget-tracker/budgets-mgmt/pages/BudgetCreatePage';
import ManualBudgetCreator from '@/features/budget-tracker/budgets-mgmt/components/ManualBudgetCreator';
import { AIBudgetCreation } from '@/features/budget-tracker/budgets-mgmt/pages/AIBudgetCreation';
import DelayedSpinner from '../../components/DelayedSpinner';
import UserSettingsPage from '../user-settings/pages/UserSettingsPage';
import AboutPage from '../about/pages/AboutPage';
import AccountPage from '../user-account/pages/AccountPage';
import { useAppLifecycle } from '@/hooks/useAppLifecycle';
import CopyPromptOnboarding from '@/features/budget-tracker/onboarding/pages/CopyPromptOnboarding';
import '@/features/budget-tracker/onboarding/styles/CopyPromptOnboarding.scss';
import AIChatPage from '@/features/ai-chat/pages/AIChatPage';
import SubscriptionPage from '@/core/features/subscription/pages/SubscriptionPage';
import { ReceiptScannerPage } from '@/features/receipt-scanner/pages/ReceiptScannerPage';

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

  if (!isPlatform('android')) {
    console.log(
      '>>> StatusBar: Not Android, using standard StatusBar plugin only',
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

  // Check if plugins are available
  if (!isPlatform('hybrid') || !Capacitor.isPluginAvailable('StatusBar')) {
    console.log('>>> StatusBar: Plugins not available, exiting');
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

  // Check if plugins are available
  if (!isPlatform('hybrid') || !Capacitor.isPluginAvailable('StatusBar')) {
    console.log('>>> StatusBar: Plugins not available for immediate update');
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
  const { budgetTrackerService, preferences, budgets, selectedBudget } =
    useApp();

  // Handle app lifecycle events to refresh data when app becomes active
  useAppLifecycle();

  // Load translations when user changes
  useEffect(() => {
    if (!user) return;

    // Get user document from Firestore to access loc field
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
        history.replace(ROUTES.LOGIN);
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
          <PrivateRoute
            exact
            path={ROUTES.BUDGET_TRACKER_CREATE}
            component={BudgetCreatePage}
          />
          <PrivateRoute
            exact
            path={ROUTES.BUDGET_TRACKER_CREATE_MANUAL}
            component={ManualBudgetCreator}
          />
          <PrivateRoute
            exact
            path={ROUTES.BUDGET_TRACKER_CREATE_WITH_AI}
            component={AIBudgetCreation}
          />
          <PrivateRoute
            exact
            path={ROUTES.BUDGET_TRACKER_BUDGETS}
            render={renderBudgetsPage}
          />
          <PrivateRoute
            exact
            path={ROUTES.BUDGET_TRACKER_ONBOARDING_AI}
            component={CopyPromptOnboarding}
          />
          <Route
            path={ROUTES.BUDGET_TRACKER_TABS}
            render={() => <TabsContainer />}
          />
          <Route exact path={ROUTES.BUDGET_TRACKER}>
            <Redirect to={ROUTES.BUDGET_TRACKER_BUDGETS} />
          </Route>
          <Route exact path="/">
            <Redirect to={ROUTES.BUDGET_TRACKER} />
          </Route>
          <Route exact path={ROUTES.ABOUT} component={AboutPage} />
          <Route exact path={ROUTES.USER_ACCOUNT} component={AccountPage} />
          <Route
            exact
            path={ROUTES.USER_SETTINGS}
            component={UserSettingsPage}
          />
          <PrivateRoute
            exact
            path={ROUTES.AI_CHAT}
            component={AIChatPage}
          />
          <PrivateRoute
            exact
            path={ROUTES.RECEIPT_SCANNER}
            component={ReceiptScannerPage}
          />
          <PrivateRoute
            exact
            path={ROUTES.USER_SUBSCRIPTION}
            component={SubscriptionPage}
          />
          <Route path="*">
            <Redirect to="/" />
          </Route>
        </Switch>
      </div>
    );
  };

  const shouldShowSplitPane = Boolean(user && preferences.isMenuOpen);

  if (!shouldShowSplitPane) {
    return renderPage();
  } else {
    return (
      <DraggableSplitPane
        contentId="main-content"
        when={true}
        menu={<SideMenu />}
      >
        {renderPage()}
      </DraggableSplitPane>
    );
  }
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
      </ThemeContext.Provider>
    </IonApp>
  );
};

export default App;
