import React, { useEffect, useState } from 'react';
import { Redirect, Route, Switch } from 'react-router-dom';
import {
  IonApp,
  IonRouterOutlet,
  IonSplitPane,
  setupIonicReact,
} from '@ionic/react';
import { IonReactRouter } from '@ionic/react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AuthProvider } from '../auth/contexts/AuthContext';
import AdminAuthGuard from '../auth/components/AdminAuthGuard';
import LoginPage from '../auth/pages/LoginPage';
import DashboardPage from '../dashboard/pages/DashboardPage';
import AdminMenu from './components/AdminMenu';
import { ROUTES } from './Routes';

// Market Intelligence Pages
import MarketIntelligenceDashboard from '../market-intelligence/pages/MarketIntelligenceDashboard';
import DrilldownView from '../market-intelligence/pages/DrilldownView';
import KeywordManager from '../market-intelligence/pages/KeywordManager';
import BrandMentionReview from '../market-intelligence/pages/BrandMentionReview';

// Import Ionic CSS
import '@ionic/react/css/core.css';
import '@ionic/react/css/normalize.css';
import '@ionic/react/css/structure.css';
import '@ionic/react/css/typography.css';
import '@ionic/react/css/padding.css';
import '@ionic/react/css/float-elements.css';
import '@ionic/react/css/text-alignment.css';
import '@ionic/react/css/text-transformation.css';
import '@ionic/react/css/flex-utils.css';
import '@ionic/react/css/display.css';
import '@ionic/react/css/palettes/dark.class.css';

// Theme variables
import '../../../theme/variables.scss';

// Setup Ionic React
setupIonicReact();

const THEME_PREFERENCE_KEY = 'adminAppTheme';

// Create a client for React Query
const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
});

const App: React.FC = () => {
  const [isDark, setIsDark] = useState(false);

  useEffect(() => {
    // Load theme preference
    const savedTheme = localStorage.getItem(THEME_PREFERENCE_KEY);
    const prefersDark = savedTheme ? JSON.parse(savedTheme) : false;
    setIsDark(prefersDark);
    document.body.classList.toggle('dark', prefersDark);
  }, []);

  const toggleTheme = () => {
    const newTheme = !isDark;
    setIsDark(newTheme);
    document.body.classList.toggle('dark', newTheme);
    localStorage.setItem(THEME_PREFERENCE_KEY, JSON.stringify(newTheme));
  };

  return (
    <IonApp>
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          <IonReactRouter>
            <IonSplitPane contentId="main">
              <AdminMenu isDark={isDark} toggleTheme={toggleTheme} />
              <IonRouterOutlet id="main">
              <Switch>
                <Route exact path={ROUTES.LOGIN} component={LoginPage} />
                <AdminAuthGuard
                  exact
                  path={ROUTES.DASHBOARD}
                  component={DashboardPage}
                />

                {/* Market Intelligence Routes */}
                <AdminAuthGuard
                  exact
                  path={ROUTES.MARKET_INTELLIGENCE}
                  component={MarketIntelligenceDashboard}
                />
                <AdminAuthGuard
                  exact
                  path={ROUTES.MARKET_INTELLIGENCE_DRILLDOWN}
                  component={DrilldownView}
                />
                <AdminAuthGuard
                  exact
                  path={ROUTES.MARKET_INTELLIGENCE_KEYWORDS}
                  component={KeywordManager}
                />
                <AdminAuthGuard
                  exact
                  path={ROUTES.MARKET_INTELLIGENCE_BRAND_MENTIONS}
                  component={BrandMentionReview}
                />

                <AdminAuthGuard
                  exact
                  path="/"
                  render={() => <Redirect to={ROUTES.DASHBOARD} />}
                />
                {/* Add more routes as we build the features */}
                <Route render={() => <Redirect to={ROUTES.DASHBOARD} />} />
              </Switch>
            </IonRouterOutlet>
          </IonSplitPane>
        </IonReactRouter>
      </AuthProvider>
    </QueryClientProvider>
    </IonApp>
  );
};

export default App;