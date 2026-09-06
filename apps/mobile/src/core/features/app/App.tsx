import { useEffect, useState, useCallback, useMemo, Suspense } from 'react';
import { lazyWithRetry } from '@/core/utils/lazyWithRetry';
import { Redirect, Route, useHistory, Switch } from 'react-router-dom';
import { IonApp, IonPage, IonContent, isPlatform } from '@ionic/react';
import { useAppToast } from '@/core/hooks/useAppToast';
import { IonReactRouter } from '@ionic/react-router';
import { onAuthStateChanged } from 'firebase/auth';
import { Preferences } from '@capacitor/preferences';
import { StatusBar, Style } from '@capacitor/status-bar';
import { EdgeToEdge } from '@capawesome/capacitor-android-edge-to-edge-support';
import { Capacitor } from '@capacitor/core';
// Configure status bar for mobile platforms with dynamic theming
import { auth } from '@/core/config/firebase-config';
import {
  AuthProvider,
  useAuth,
} from '@/core/features/user-account/contexts/AuthContext';
import { AppProvider, useApp } from '@/core/features/app/contexts/AppContext';
// Initialize subscription service early to check status on app load
import { subscriptionService } from '@/core/features/subscription/services/SubscriptionService';
import PrivateRoute from '@/core/route-guards/PrivateRoute';
// Eager load: Login, HomePage, and PublicBudgetView (no dependency on AppContext)
import LoginPage from '@/core/features/user-account/pages/LoginPage';
import HomePage from '@/core/features/home/pages/HomePage';
import PublicBudgetView from '@/features/budget-tracker/budgets-mgmt/pages/PublicBudgetView';
import NavigationBridge from '@/core/components/NavigationBridge';
import { PlatformIconProvider } from '@/core/features/platform/contexts/PlatformIconContext';
import { ROUTES, isPublicSharePath } from '@/core/features/app/Routes';
import { useFontSize } from '@/core/hooks/useFontSize';
import { DateFormatProvider } from '@/core/contexts/DateFormatContext';
import { DiscardDialogProvider } from '@/core/contexts/DiscardDialogContext';
import { IconService } from '@/core/services/IconService';
import { CreditBalanceProvider } from '@/features/credits';

// Lazy load: Pages loaded after auth (use AppContext, loaded on demand)
const BudgetTrackerLayout = lazyWithRetry(
  () =>
    import(
      '@/features/budget-tracker/budgets-mgmt/components/BudgetTrackerLayout'
    ),
);
const UserSettingsPage = lazyWithRetry(
  () => import('../user-settings/pages/UserSettingsPage'),
);
const NotificationsPage = lazyWithRetry(
  () => import('../notifications/pages/NotificationsPage'),
);
const SupportPage = lazyWithRetry(() => import('../support/pages/SupportPage'));
const SupportTicketPage = lazyWithRetry(
  () => import('../support/pages/SupportTicketPage'),
);
const AboutPage = lazyWithRetry(() => import('../about/pages/AboutPage'));
const AccountPage = lazyWithRetry(
  () => import('../user-account/pages/AccountPage'),
);
const UserProfilePage = lazyWithRetry(
  () => import('../user-account/pages/UserProfilePage'),
);
const ThemesPage = lazyWithRetry(
  () => import('@/features/theming/pages/ThemesPage'),
);
const IconSetsPage = lazyWithRetry(
  () => import('@/features/theming/pages/IconSetsPage'),
);
const IconsPage = lazyWithRetry(
  () => import('@/features/theming/pages/IconsPage'),
);
const DiscoverPage = lazyWithRetry(
  () => import('@/features/theming/pages/DiscoverPage'),
);
const ProfilePage = lazyWithRetry(
  () => import('@/features/theming/pages/ProfilePage'),
);
// Public, unauthenticated view of a published list/recipe by slug (the consumer
// side of the publish viral loop, D8). Lazy because it pulls the publishing
// feature; reads its snapshot itself (no auth needed to view).
const PublishedView = lazyWithRetry(
  () => import('@/features/publishing/pages/PublishedView'),
);
import {
  AppHeaderProvider,
  useAppHeaderConfig,
} from '@/core/components/AppHeader/AppHeaderContext';
import AppHeader from '@/core/components/AppHeader/AppHeader';
import { NotificationProvider } from '@/core/features/notifications/contexts/NotificationContext';
import SupportModalProvider from '@/core/features/support/SupportModalProvider';
import SupportRouteGate from '@/core/features/support/SupportRouteGate';

/**
 * Wrapper for standalone pages that need AppHeader (outside BudgetTrackerLayout)
 */
const StandalonePageWrapper: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => {
  const { config } = useAppHeaderConfig();
  return (
    <>
      <AppHeader
        onSearch={config.onSearch}
        searchQuery={config.searchQuery}
        filteredCount={config.filteredCount}
        additionalToolbar={config.additionalToolbar}
        featureName={config.featureName}
        contextName={config.contextName}
        contextActionButton={config.contextActionButton}
        extraButtons={config.extraButtons}
      />
      {children}
    </>
  );
};
// Receipt Scanner and Price Intelligence (ON HOLD)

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
import '../../../theme/global.scss';
import { loadLocaleTranslations } from '../../../translations';
import DelayedSpinner from '../../components/DelayedSpinner';
import { useAppLifecycle } from '@/hooks/useAppLifecycle';
import { BalanceChangeToastMount } from '@/hooks/BalanceChangeToastMount';
import {
  ThemeContext,
  useThemeApplication,
  appDarkModeClasses,
  type CustomThemeState,
} from '@/core/contexts/ThemeContext';
import type { ThemeData } from '@my-eb-app/shared/schemas/budget-tracker';
import { StorageUtils } from '@/core/utils/StorageUtils';
import { preconnectGoogleFonts } from '@/features/theming/utils/google-fonts-loader';
import { ThemeApiService } from '@/services/api/entities/ThemeApiService';
import {
  getThemePaletteFromColors,
  DEFAULT_PALETTE,
  DEFAULT_INCOME_COLOR,
  DEFAULT_DISABLED_COLOR,
  type ThemePalette,
} from '@my-eb-app/shared';
import { ConnectionToast } from '../../components/ConnectionToast';
import { StaleDataIndicator } from '../../components/StaleDataIndicator';
import { dataSyncSSE } from '@/services/DataSyncSSEService';
import { FullscreenOverlayProvider } from '@/core/contexts/FullscreenOverlayContext';
import { ReceiptCameraProvider } from '@/features/receipts/components/ReceiptCameraProvider';

// Preconnect to Google Fonts for faster font loading when themes are applied
preconnectGoogleFonts();

// Force subscription service initialization to check status on app load
// The service constructor sets up auth listener that checks subscription on login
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

// Update the theme-color meta tag for PWA status bar theming
// This affects the browser chrome/status bar color when running as a PWA
const updateThemeColorMeta = (color: string) => {
  const metaThemeColor = document.querySelector('meta[name="theme-color"]');
  if (metaThemeColor) {
    metaThemeColor.setAttribute('content', color);
  }
};

// Enhanced status bar configuration using both EdgeToEdge and StatusBar plugins
// Note: PWA theme-color meta tag is handled separately by the useEffect watching backgroundColor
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
    // console.log('Device info:', deviceInfo);

    // Step 1: Enable edge-to-edge mode (this handles Android 15 properly)
    await EdgeToEdge.enable();
    // Step 2: Set background color using EdgeToEdge plugin
    await EdgeToEdge.setBackgroundColor({
      color: isDark ? '#1a1a1a' : '#ffffff',
    });

    // Step 3: Set icon style using official StatusBar plugin
    await StatusBar.setStyle({
      style: isDark ? Style.Dark : Style.Light,
    });
  } catch (error) {
    console.error('StatusBar: Configuration failed:', error);
  }
};

// For immediate theme switching without delays
// Note: PWA theme-color meta tag is handled separately by the useEffect watching backgroundColor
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
      console.error('StatusBar: iOS immediate update failed:', error);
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
    console.error('StatusBar: Immediate theme change failed:', error);
  }
};

const AppContent: React.FC = () => {
  const history = useHistory();
  const { user, loading } = useAuth();
  const { budgetTrackerService } = useApp();
  const { present: presentToast } = useAppToast();

  // Initialize font size accessibility setting
  // This hook automatically applies the user's font size preference from settings
  useFontSize();

  // Handle app lifecycle events (visibility, inactivity, online/offline)
  useAppLifecycle();

  // Global rate limit toast handler
  useEffect(() => {
    const handleRateLimit = (event: CustomEvent<{ message: string }>) => {
      presentToast({
        message: event.detail.message,
        duration: 5000,
        color: 'warning',
      });
    };

    window.addEventListener('api:rate-limit', handleRateLimit as EventListener);
    return () => {
      window.removeEventListener(
        'api:rate-limit',
        handleRateLimit as EventListener,
      );
    };
  }, [presentToast]);

  // Connection toast state management
  const [showConnectionToast, setShowConnectionToast] = useState(false);
  const [connectionInfo, setConnectionInfo] = useState({
    disconnectedSince: null as Date | null,
    attemptCount: 0,
  });

  // Subscribe to connection state events for toast
  useEffect(() => {
    const unsubscribe = dataSyncSSE.subscribe(
      'system.connection-state',
      (data: any) => {
        if (data.state === 'reconnecting-notify') {
          setShowConnectionToast(true);
          setConnectionInfo({
            disconnectedSince: data.disconnectedSince,
            attemptCount: data.attemptCount,
          });
        } else if (data.state === 'connected') {
          setShowConnectionToast(false);
        }
      },
    );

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

        // Only redirect to login if not in redirect flow, not already on the
        // login page, and not on a public share link (published snapshots and
        // public-budget previews render their own signed-out states).
        if (
          !hasRedirectConsent &&
          history.location.pathname !== ROUTES.LOGIN &&
          !isPublicSharePath(history.location.pathname)
        ) {
          const currentUrl =
            history.location.pathname +
            history.location.search +
            history.location.hash;
          // Don't add redirect parameter for home page - just go to login
          if (currentUrl === '/') {
            history.replace(ROUTES.LOGIN);
          } else {
            // Include redirect URL in query string for visibility and bookmarkability
            history.replace(
              `${ROUTES.LOGIN}?redirect=${encodeURIComponent(currentUrl)}`,
            );
          }
        }
      }
      // Note: We don't need to handle authenticated user on login page here
      // The Route render function intercepts the login route and redirects if user exists
    });

    return () => unsubscribe();
  }, [history]);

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
          {/* Intercept login route: if user is authenticated, redirect to intended destination */}
          <Route
            exact
            path={ROUTES.LOGIN}
            render={(props) => {
              if (user) {
                // Check for redirect URL from query parameter
                const params = new URLSearchParams(props.location.search);
                const redirectUrl = params.get('redirect');
                if (redirectUrl) {
                  return <Redirect to={redirectUrl} />;
                }
                return <Redirect to={ROUTES.HOME} />;
              }
              return <LoginPage />;
            }}
          />
          <Route
            exact
            path={ROUTES.BUDGET_TRACKER_PUBLIC_BUDGET}
            component={PublicBudgetView}
          />
          <Route
            exact
            path={ROUTES.PUBLISHED_VIEW}
            render={() => (
              <Suspense fallback={<DelayedSpinner delay={0} />}>
                <PublishedView />
              </Suspense>
            )}
          />
          <PrivateRoute exact path={ROUTES.HOME} component={HomePage} />
          <PrivateRoute
            path={ROUTES.BUDGET_TRACKER}
            render={() => (
              <Suspense fallback={<DelayedSpinner delay={0} />}>
                <BudgetTrackerLayout />
              </Suspense>
            )}
          />
          <Route
            exact
            path={ROUTES.ABOUT}
            render={() => (
              <Suspense fallback={<DelayedSpinner delay={0} />}>
                <AboutPage />
              </Suspense>
            )}
          />
          <PrivateRoute
            exact
            path={ROUTES.USER_BILLING}
            render={() => (
              <Suspense fallback={<DelayedSpinner delay={0} />}>
                <AccountPage />
              </Suspense>
            )}
          />
          <PrivateRoute
            exact
            path={ROUTES.USER_PROFILE}
            render={() => (
              <Suspense fallback={<DelayedSpinner delay={0} />}>
                <IonPage>
                  <AppHeaderProvider>
                    <StandalonePageWrapper>
                      <UserProfilePage />
                    </StandalonePageWrapper>
                  </AppHeaderProvider>
                </IonPage>
              </Suspense>
            )}
          />
          <PrivateRoute
            exact
            path={ROUTES.USER_SETTINGS}
            render={() => (
              <Suspense fallback={<DelayedSpinner delay={0} />}>
                <UserSettingsPage />
              </Suspense>
            )}
          />
          <PrivateRoute
            exact
            path={ROUTES.USER_NOTIFICATIONS}
            render={() => (
              <Suspense fallback={<DelayedSpinner delay={0} />}>
                <NotificationsPage />
              </Suspense>
            )}
          />
          <PrivateRoute
            exact
            path={ROUTES.USER_SUPPORT_TICKET}
            render={() => (
              <SupportRouteGate>
                <Suspense fallback={<DelayedSpinner delay={0} />}>
                  <AppHeaderProvider>
                    <SupportTicketPage />
                  </AppHeaderProvider>
                </Suspense>
              </SupportRouteGate>
            )}
          />
          <PrivateRoute
            exact
            path={ROUTES.USER_SUPPORT}
            render={() => (
              <SupportRouteGate>
                <Suspense fallback={<DelayedSpinner delay={0} />}>
                  <AppHeaderProvider>
                    <SupportPage />
                  </AppHeaderProvider>
                </Suspense>
              </SupportRouteGate>
            )}
          />
          <PrivateRoute
            exact
            path={ROUTES.THEMES_COMMUNITY}
            render={() => (
              <Suspense fallback={<DelayedSpinner delay={0} />}>
                <IonPage>
                  <AppHeaderProvider>
                    <StandalonePageWrapper>
                      <ThemesPage initialSegment="community" />
                    </StandalonePageWrapper>
                  </AppHeaderProvider>
                </IonPage>
              </Suspense>
            )}
          />
          <PrivateRoute
            exact
            path={ROUTES.THEMES}
            render={() => (
              <Suspense fallback={<DelayedSpinner delay={0} />}>
                <IonPage>
                  <AppHeaderProvider>
                    <StandalonePageWrapper>
                      <ThemesPage initialSegment="my" />
                    </StandalonePageWrapper>
                  </AppHeaderProvider>
                </IonPage>
              </Suspense>
            )}
          />
          <PrivateRoute
            exact
            path={ROUTES.ICON_SETS_COMMUNITY}
            render={() => (
              <Suspense fallback={<DelayedSpinner delay={0} />}>
                <IonPage>
                  <AppHeaderProvider>
                    <StandalonePageWrapper>
                      <IconSetsPage initialSegment="community" />
                    </StandalonePageWrapper>
                  </AppHeaderProvider>
                </IonPage>
              </Suspense>
            )}
          />
          <PrivateRoute
            exact
            path={ROUTES.ICON_SETS}
            render={() => (
              <Suspense fallback={<DelayedSpinner delay={0} />}>
                <IonPage>
                  <AppHeaderProvider>
                    <StandalonePageWrapper>
                      <IconSetsPage initialSegment="my" />
                    </StandalonePageWrapper>
                  </AppHeaderProvider>
                </IonPage>
              </Suspense>
            )}
          />
          <PrivateRoute
            exact
            path={ROUTES.ICON_SET_DETAIL}
            render={() => (
              <Suspense fallback={<DelayedSpinner delay={0} />}>
                <IonPage>
                  <AppHeaderProvider>
                    <StandalonePageWrapper>
                      <IconsPage />
                    </StandalonePageWrapper>
                  </AppHeaderProvider>
                </IonPage>
              </Suspense>
            )}
          />
          <PrivateRoute
            exact
            path={ROUTES.DISCOVER}
            render={() => (
              <Suspense fallback={<DelayedSpinner delay={0} />}>
                <IonPage>
                  <AppHeaderProvider>
                    <StandalonePageWrapper>
                      <DiscoverPage />
                    </StandalonePageWrapper>
                  </AppHeaderProvider>
                </IonPage>
              </Suspense>
            )}
          />
          <PrivateRoute
            exact
            path={ROUTES.PROFILE_BUDGETS}
            render={() => (
              <Suspense fallback={<DelayedSpinner delay={0} />}>
                <IonPage>
                  <AppHeaderProvider>
                    <StandalonePageWrapper>
                      <ProfilePage />
                    </StandalonePageWrapper>
                  </AppHeaderProvider>
                </IonPage>
              </Suspense>
            )}
          />
          <PrivateRoute
            exact
            path={ROUTES.PROFILE_THEMES}
            render={() => (
              <Suspense fallback={<DelayedSpinner delay={0} />}>
                <IonPage>
                  <AppHeaderProvider>
                    <StandalonePageWrapper>
                      <ProfilePage />
                    </StandalonePageWrapper>
                  </AppHeaderProvider>
                </IonPage>
              </Suspense>
            )}
          />
          <PrivateRoute
            exact
            path={ROUTES.PROFILE_ICON_SETS}
            render={() => (
              <Suspense fallback={<DelayedSpinner delay={0} />}>
                <IonPage>
                  <AppHeaderProvider>
                    <StandalonePageWrapper>
                      <ProfilePage />
                    </StandalonePageWrapper>
                  </AppHeaderProvider>
                </IonPage>
              </Suspense>
            )}
          />
          <PrivateRoute
            exact
            path={ROUTES.PROFILE_LISTS}
            render={() => (
              <Suspense fallback={<DelayedSpinner delay={0} />}>
                <IonPage>
                  <AppHeaderProvider>
                    <StandalonePageWrapper>
                      <ProfilePage />
                    </StandalonePageWrapper>
                  </AppHeaderProvider>
                </IonPage>
              </Suspense>
            )}
          />
          <PrivateRoute
            exact
            path={ROUTES.PROFILE}
            render={() => (
              <Suspense fallback={<DelayedSpinner delay={0} />}>
                <IonPage>
                  <AppHeaderProvider>
                    <StandalonePageWrapper>
                      <ProfilePage />
                    </StandalonePageWrapper>
                  </AppHeaderProvider>
                </IonPage>
              </Suspense>
            )}
          />
          <Route path="*">
            <Redirect to={ROUTES.HOME} />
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
        onRefresh={() => window.location.reload()}
        onDismiss={() => setShowConnectionToast(false)}
      />
      {/* Stale data indicator - shows when refetch is rate-limited */}
      <StaleDataIndicator />
    </>
  );
};

const App: React.FC = () => {
  // Initialize theme state with loading
  const [isDark, setIsDark] = useState<boolean | null>(null);

  // Custom theme state for budget-specific themes
  const [customTheme, setCustomTheme] = useState<CustomThemeState>({
    themeId: null,
    themeData: null,
    isLoading: false,
  });

  // Apply custom theme to DOM when it changes. While a custom theme is
  // applied, Ionic's `ion-palette-dark` class must stay off <html> and
  // IonApp: dark.class.css would re-scope every --ion-* variable over the
  // theme's values (pages then render default dark instead of the theme).
  const customThemeApplied = useThemeApplication(isDark ?? false, customTheme);

  // Compute palette and background color for dynamic category/account colors
  const { palette, backgroundColor } = useMemo(() => {
    const currentIsDark = isDark ?? false;
    const defaultPalette: ThemePalette = {
      pal: DEFAULT_PALETTE,
      inc: DEFAULT_INCOME_COLOR,
      dis: DEFAULT_DISABLED_COLOR,
    };
    const defaultBg = currentIsDark ? '#1e1e1e' : '#ffffff';

    if (!customTheme.themeData) {
      return { palette: defaultPalette, backgroundColor: defaultBg };
    }

    const variant = currentIsDark
      ? customTheme.themeData.dark
      : customTheme.themeData.light;

    // Defensive check: variant or variant.colors might be undefined if theme data is malformed
    if (!variant?.colors) {
      return { palette: defaultPalette, backgroundColor: defaultBg };
    }

    const themePalette = getThemePaletteFromColors(variant.colors);
    const bg = variant.colors.background ?? defaultBg;

    return { palette: themePalette, backgroundColor: bg };
  }, [isDark, customTheme.themeData]);

  const applyCustomTheme = useCallback(
    (themeId: string | null, themeData: ThemeData | null) => {
      setCustomTheme({
        themeId,
        themeData,
        isLoading: false,
      });
      // Cache theme data for instant loading on next app start
      StorageUtils.saveCachedTheme(themeId, themeData);
    },
    [],
  );

  const clearCustomTheme = useCallback(() => {
    setCustomTheme({
      themeId: null,
      themeData: null,
      isLoading: false,
    });
    // Clear cached theme
    StorageUtils.clearCachedTheme();
  }, []);

  // Initialize theme on mount - load both isDark and cached custom theme.
  // The two reads are independent; running them in parallel shaves a
  // storage-bridge round-trip off first paint (F-L1: the whole tree renders
  // null until isDark resolves).
  useEffect(() => {
    const initializeThemes = async () => {
      const [darkMode, cachedTheme] = await Promise.all([
        getInitialTheme(),
        StorageUtils.getCachedTheme(),
      ]);
      setIsDark(darkMode);

      if (cachedTheme?.themeId && cachedTheme?.themeData) {
        setCustomTheme({
          themeId: cachedTheme.themeId,
          themeData: cachedTheme.themeData as ThemeData,
          isLoading: false,
        });
      }
    };
    initializeThemes();
  }, []);

  // Sync Ionic's dark palette class on <html>. ThemeContext removes the class
  // when it applies a custom theme and restores it when it clears one; this
  // effect enforces the same rule (via customThemeApplied), so effect ordering
  // between the two can never leave a stale class behind.
  useEffect(() => {
    if (isDark !== null) {
      document.documentElement.classList.toggle(
        'ion-palette-dark',
        isDark && !customThemeApplied,
      );
    }
  }, [isDark, customThemeApplied]);

  useEffect(() => {
    // Only save theme if it's been initialized
    if (isDark !== null) {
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

  // Initialize IconService singleton
  useEffect(() => {
    IconService.initialize();
    return () => {
      IconService.destroy();
    };
  }, []);

  // Listen for theme updates and refresh if the updated theme is currently active
  // This handles the case where user edits a theme from ThemesPage (outside BudgetTrackerLayout)
  useEffect(() => {
    const themeApi = ThemeApiService.getInstance();
    const subscription = themeApi.themeUpdated$.subscribe(
      async (updatedThemeId) => {
        // Only refresh if the updated theme is the currently active theme
        if (updatedThemeId && updatedThemeId === customTheme.themeId) {
          try {
            const response = await themeApi.get(updatedThemeId);
            if (response.theme.data) {
              // Update state and cache with fresh theme data
              setCustomTheme({
                themeId: updatedThemeId,
                themeData: response.theme.data,
                isLoading: false,
              });
              StorageUtils.saveCachedTheme(updatedThemeId, response.theme.data);
            }
          } catch (error) {
            console.error('[App] Failed to refresh theme after update:', error);
          }
        }
      },
    );

    return () => subscription.unsubscribe();
  }, [customTheme.themeId]);

  // Update PWA theme-color meta tag when custom theme background changes
  // This ensures the browser chrome matches the custom theme's background color
  useEffect(() => {
    if (backgroundColor) {
      updateThemeColorMeta(backgroundColor);
    }
  }, [backgroundColor]);

  // Enhanced toggle theme function with immediate status bar updates
  const toggleTheme = useCallback(async () => {
    const newTheme = !isDark;

    // Apply theme change immediately to DOM
    setIsDark(newTheme);

    // Configure status bar immediately (no delay) for instant visual feedback
    // This works for both PWAs (meta tag) and native apps (Capacitor plugins)
    await configureStatusBarImmediate(newTheme);
  }, [isDark]);

  // Memoized (R-L1): App re-renders rarely, but every theme/customTheme
  // change re-rendered all ThemeContext consumers via a fresh value literal.
  const themeContextValue = useMemo(
    () => ({
      isDark: isDark ?? false,
      toggleTheme,
      customTheme,
      applyCustomTheme,
      clearCustomTheme,
      palette,
      backgroundColor,
    }),
    [
      isDark,
      toggleTheme,
      customTheme,
      applyCustomTheme,
      clearCustomTheme,
      palette,
      backgroundColor,
    ],
  );

  // Don't render until theme is initialized
  if (isDark === null) {
    return null;
  }

  const darkClasses = appDarkModeClasses(isDark, customThemeApplied);

  return (
    <IonApp className={darkClasses.join(' ')}>
      <ThemeContext.Provider value={themeContextValue}>
        <DateFormatProvider>
          <DiscardDialogProvider>
            <PlatformIconProvider>
              <AuthProvider>
                <CreditBalanceProvider>
                  <AppProvider>
                    <NotificationProvider>
                      <IonReactRouter>
                        <NavigationBridge />
                        <FullscreenOverlayProvider>
                          <ReceiptCameraProvider>
                            <SupportModalProvider>
                              <AppContent />
                              <BalanceChangeToastMount />
                            </SupportModalProvider>
                          </ReceiptCameraProvider>
                        </FullscreenOverlayProvider>
                        <div
                          id="portal-root"
                          className={darkClasses.join(' ')}
                        />
                      </IonReactRouter>
                    </NotificationProvider>
                  </AppProvider>
                </CreditBalanceProvider>
              </AuthProvider>
            </PlatformIconProvider>
          </DiscardDialogProvider>
        </DateFormatProvider>
      </ThemeContext.Provider>
    </IonApp>
  );
};

export default App;
