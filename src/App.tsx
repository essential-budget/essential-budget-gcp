import { useEffect, useState, useCallback } from 'react';
import { Redirect, Route, useHistory, Switch } from 'react-router-dom';
import { IonApp, setupIonicReact, IonPage, IonContent } from '@ionic/react';
import { IonReactRouter } from '@ionic/react-router';
import { onAuthStateChanged } from 'firebase/auth';
import { Preferences } from '@capacitor/preferences';
import { auth } from './firebase-config';
import { AuthProvider, useAuth } from '@/contexts/AuthContext';
import { AppProvider, useApp } from '@/contexts/AppContext';
import PrivateRoute from '@/route-guards/PrivateRoute';
import TabsContainer from '@/components/TabsContainer'; // Import the new component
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
import ForgotPasswordPage from '@/pages/ForgotPasswordPage';
import ChangePasswordPage from '@/pages/ChangePasswordPage';
import { loadLocaleTranslations } from './translations';
import BudgetsPage from './pages/BudgetsPage';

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

// Function to get the initial theme state
const getInitialTheme = async (): Promise<boolean> => {
  try {
    const { value } = await Preferences.get({ key: THEME_PREFERENCE_KEY });
    return value ? JSON.parse(value) : false;
  } catch (error) {
    console.error('Error reading theme preference:', error);
    return false;
  }
};

const AppContent: React.FC = () => {
  const history = useHistory();
  const { user } = useAuth();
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

  const renderPage = () => {
    return (
      <div id="main-content">
        <Switch>
          <Route exact path={ROUTES.LOGIN} component={LoginPage} />
          <Route
            exact
            path={ROUTES.FORGOT_PASSWORD}
            component={ForgotPasswordPage}
          />
          <PrivateRoute
            exact
            path={ROUTES.CHANGE_PASSWORD}
            component={ChangePasswordPage}
            requiresPasswordProvider={true}
          />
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
        } catch (error) {
          console.error('Error saving theme preference:', error);
        }
      };
      saveTheme();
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
