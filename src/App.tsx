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
import { Capacitor } from '@capacitor/core';
// Configure status bar for mobile platforms with dynamic theming
import { Device } from '@capacitor/device';
import { auth } from './firebase-config';
import { AuthProvider, useAuth } from '@/contexts/AuthContext';
import { AppProvider, useApp } from '@/contexts/AppContext';
import PrivateRoute from '@/route-guards/PrivateRoute';
import TabsContainer from '@/components/TabsContainer';
import LoginPage from '@/pages/LoginPage';
import DraggableSplitPane from '@/components/DraggableSplitPane';
import { PlatformIconProvider } from '@/contexts/PlatformIconContext';
import SideMenu from '@/components/SideMenu';
import { ROUTES } from '@/types/Routes';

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
import './theme/variables.scss';
// Create ThemeContext
import { createContext, useContext } from 'react';
import { loadLocaleTranslations } from './translations';
import BudgetsPage from './pages/BudgetsPage';
import DelayedSpinner from './components/DelayedSpinner';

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

const configureStatusBar = async (isDark: boolean) => {
  console.log('>>> StatusBar: Starting configuration...');

  // Check platform detection
  console.log('>>> Platform checks:', {
    isPlatformHybrid: isPlatform('hybrid'),
    isPlatformAndroid: isPlatform('android'),
    isNativePlatform: Capacitor.isNativePlatform(),
    isPluginAvailable: Capacitor.isPluginAvailable('StatusBar'),
    userAgent: navigator.userAgent,
  });

  if (!isPlatform('hybrid') || !Capacitor.isPluginAvailable('StatusBar')) {
    console.log('>>> StatusBar: Not available, exiting');
    return;
  }

  try {
    // Get device info for debugging
    const deviceInfo = await Device.getInfo();
    console.log('>>> Device info:', deviceInfo);

    // Test if StatusBar.getInfo works (this is a good indicator)
    try {
      const statusBarInfo = await StatusBar.getInfo();
      console.log('>>> StatusBar.getInfo() success:', statusBarInfo);
    } catch (infoError) {
      console.error('>>> StatusBar.getInfo() failed:', infoError);
      return; // If getInfo fails, the plugin isn't working
    }

    console.log('>>> StatusBar: Starting configuration with delay...');
    await new Promise((resolve) => setTimeout(resolve, 500)); // Longer delay

    // Test each method individually
    try {
      await StatusBar.setOverlaysWebView({ overlay: false });
      console.log('>>> StatusBar: setOverlaysWebView SUCCESS');
    } catch (error) {
      console.error('>>> StatusBar: setOverlaysWebView FAILED:', error);
    }

    try {
      await StatusBar.setStyle({
        style: isDark ? Style.Dark : Style.Light,
      });
      console.log('>>> StatusBar: setStyle SUCCESS');
    } catch (error) {
      console.error('>>> StatusBar: setStyle FAILED:', error);
    }

    try {
      await StatusBar.setBackgroundColor({
        color: isDark ? '#1a1a1a' : '#ffffff',
      });
      console.log('>>> StatusBar: setBackgroundColor SUCCESS');
    } catch (error) {
      console.error('>>> StatusBar: setBackgroundColor FAILED:', error);
    }

    console.log('>>> StatusBar: Configuration completed');
  } catch (error) {
    console.error('>>> StatusBar: Fatal error:', error);
  }
};

const AppContent: React.FC = () => {
  const history = useHistory();
  const { user, loading } = useAuth();
  const { budgetTrackerService, preferences, budgets, selectedBudget } =
    useApp();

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
          <Route exact path="/">
            <Redirect to={ROUTES.BUDGET_TRACKER} />
          </Route>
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
      const saveTheme = async () => {
        try {
          await Preferences.set({
            key: THEME_PREFERENCE_KEY,
            value: JSON.stringify(isDark),
          });

          // Configure status bar when theme changes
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

  const toggleTheme = () => {
    setIsDark((prev) => !prev);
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
