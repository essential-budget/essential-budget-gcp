import {
  IonContent,
  IonPage,
  IonText,
  IonItem,
  IonLabel,
  IonCard,
  IonCardContent,
} from '@ionic/react';
import { EBCheckbox } from '@/core/components/EBCheckbox';
import { useAppToast } from '@/core/hooks/useAppToast';
import { Icon } from '@/core/components/Icon';
import { warningOutline } from 'ionicons/icons';
import { useState, useEffect, useCallback } from 'react';
import { useHistory, useLocation } from 'react-router-dom';
import { signInWithPopup, AuthError } from 'firebase/auth';
import { auth, provider } from '@/core/config/firebase-config';
import { AuthService } from '@/core/features/user-account/services/AuthService';
import AppHeader from '@/core/components/AppHeader/AppHeader';
import { PlatformService } from '@/core/features/platform/services/PlatformService';
import { ROUTES } from '@/core/features/app/Routes';
import GoogleSignInButton from '@/core/features/user-account/components/GoogleSignInButton';
import { buildApiUrl } from '@/config/api';
import { fetchWithAuth } from '@/services/api/fetchWithAuth';
import { StorageUtils } from '@/core/utils/StorageUtils';
// import AppleSignInButton from '@/core/features/user-account/components/AppleSignInButton';
import { LegalText } from '@/core/components/LegalText';
import FeaturesList from '@/core/components/FeaturesList';
import './LoginPage.scss';

const LoginPage: React.FC = () => {
  const [loading, setLoading] = useState(false);
  const [consentAccepted, setConsentAccepted] = useState(false);
  const [geolocationLoading, setGeolocationLoading] = useState(true);
  const [userCountry, setUserCountry] = useState<string | null>(null);
  const [attestationId, setAttestationId] = useState<string | null>(null);
  const [geoBlockingError, setGeoBlockingError] = useState<{
    code: string;
    message: string;
  } | null>(null);
  const history = useHistory();
  const location = useLocation<{ from?: { pathname: string } }>();
  const { present } = useAppToast();

  // Reset font scale to default on login page to prevent layout issues
  useEffect(() => {
    const savedScale =
      document.documentElement.style.getPropertyValue('--user-font-scale');
    document.documentElement.style.setProperty('--user-font-scale', '16px');
    document.documentElement.style.setProperty('--user-font-scale-factor', '1');

    return () => {
      // Restore previous scale on unmount
      if (savedScale) {
        document.documentElement.style.setProperty(
          '--user-font-scale',
          savedScale,
        );
        const factor = parseFloat(savedScale) / 16;
        document.documentElement.style.setProperty(
          '--user-font-scale-factor',
          String(factor),
        );
      }
    };
  }, []);

  // Disable custom theme on login page - keep light/dark mode but ignore custom themes
  // This ensures a consistent branded experience while respecting user's dark mode preference
  useEffect(() => {
    const root = document.documentElement;
    const THEME_STYLE_ID = 'eb-custom-theme-styles';

    // Save current custom theme state to restore on unmount (not dark mode)
    const hadCustomThemeClass = root.classList.contains('eb-custom-theme');
    const themeStyleElement = document.getElementById(THEME_STYLE_ID);
    const savedThemeStyles = themeStyleElement?.textContent || null;

    // Save inline theme styles (custom theme properties only)
    const savedInlineStyles: { prop: string; value: string }[] = [];
    const themePrefixes = [
      '--eb-theme-',
      '--ion-color-',
      '--ion-background',
      '--ion-text',
      '--ion-item',
      '--ion-toolbar',
      '--ion-card',
      '--ion-tab',
      '--ion-border',
      '--ion-font',
    ];
    for (let i = 0; i < root.style.length; i++) {
      const prop = root.style[i];
      if (themePrefixes.some((prefix) => prop.startsWith(prefix))) {
        savedInlineStyles.push({
          prop,
          value: root.style.getPropertyValue(prop),
        });
      }
    }

    // Clear custom theme only - preserve dark mode class
    root.classList.remove('eb-custom-theme');
    themeStyleElement?.remove();
    savedInlineStyles.forEach(({ prop }) => root.style.removeProperty(prop));

    // If we had a custom theme, restore Ionic's dark palette class (custom themes remove it)
    if (hadCustomThemeClass && root.classList.contains('dark')) {
      root.classList.add('ion-palette-dark');
    }

    return () => {
      // Restore custom theme state when leaving login page
      if (hadCustomThemeClass) root.classList.add('eb-custom-theme');
      if (savedThemeStyles) {
        let styleEl = document.getElementById(THEME_STYLE_ID);
        if (!styleEl) {
          styleEl = document.createElement('style');
          styleEl.id = THEME_STYLE_ID;
          document.head.appendChild(styleEl);
        }
        styleEl.textContent = savedThemeStyles;
      }
      savedInlineStyles.forEach(({ prop, value }) =>
        root.style.setProperty(prop, value),
      );
      // Custom themes remove ion-palette-dark, so remove it again when restoring
      if (hadCustomThemeClass) {
        root.classList.remove('ion-palette-dark');
      }
    };
  }, []);

  // Get redirect path from query parameter
  const getRedirectPath = (): string => {
    // Check query parameter
    const params = new URLSearchParams(location.search);
    const redirectParam = params.get('redirect');
    if (redirectParam) {
      return redirectParam;
    }
    // Default to budgets page
    return ROUTES.BUDGET_TRACKER_BUDGETS;
  };

  const showToast = useCallback(
    (message: string, isError: boolean = true) => {
      present({
        message,
        duration: 3000,
        color: isError ? 'danger' : 'success',
        buttons: [
          {
            text: 'Dismiss',
            role: 'cancel',
          },
        ],
      });
    },
    [present],
  );

  // Note: Redirect logic is handled by the Route in App.tsx
  // The router intercepts the login route and redirects if user is authenticated

  // Check for geo-blocking error on mount
  useEffect(() => {
    const checkGeoBlockingError = async () => {
      const storedError = await StorageUtils.get('geoBlockingError');
      if (storedError) {
        try {
          const errorData = JSON.parse(storedError);
          // Only show error if it's recent (within last 5 minutes)
          if (Date.now() - errorData.timestamp < 5 * 60 * 1000) {
            setGeoBlockingError(errorData);
          } else {
            // Clear old error
            await StorageUtils.remove('geoBlockingError');
          }
        } catch (error) {
          console.error('Failed to parse geo-blocking error:', error);
          await StorageUtils.remove('geoBlockingError');
        }
      }
    };
    checkGeoBlockingError();
  }, []);

  // Only fetch geolocation for new users (no existing attestation)
  // Returning users with an attestationId have already been through the signup flow
  useEffect(() => {
    const checkGeolocationIfNeeded = async () => {
      try {
        // Check for existing attestation first
        const storedAttestationId = await StorageUtils.get('attestationId');
        if (storedAttestationId) {
          // Returning user - skip geolocation call
          setAttestationId(storedAttestationId);
          setUserCountry('US'); // Assume US for returning users (they already attested)
          setGeolocationLoading(false);
          return;
        }

        // New user - fetch geolocation to determine if we need to show the warning
        const response = await fetchWithAuth(buildApiUrl('/api/geolocation'), {
          skipAuth: true, // Public endpoint
        });
        const data = await response.json();
        setUserCountry(data.country);
      } catch (error) {
        console.error('Failed to fetch geolocation:', error);
        // Default to US if geolocation fails (fail-open approach)
        setUserCountry('US');
      } finally {
        setGeolocationLoading(false);
      }
    };

    checkGeolocationIfNeeded();
  }, []);

  const getErrorMessage = (error: AuthError): string => {
    switch (error.code) {
      case 'auth/popup-closed-by-user':
        return 'Sign-in was cancelled';
      case 'auth/popup-blocked':
        return 'Popup was blocked by your browser';
      case 'auth/redirect-cancelled-by-user':
        return 'Sign-in was cancelled';
      case 'auth/network-request-failed':
        return 'Network error';
      case 'auth/too-many-requests':
        return 'Too many failed attempts. Please try again later';
      default:
        return error.message || 'Authentication failed';
    }
  };

  const logAttestation = async () => {
    try {
      const newAttestationId = crypto.randomUUID();
      const geoResponse = await fetchWithAuth(buildApiUrl('/api/geolocation'), {
        skipAuth: true, // Public endpoint
      });
      const geoData = await geoResponse.json();

      await fetchWithAuth(buildApiUrl('/api/geolocation/attest'), {
        method: 'POST',
        skipAuth: true, // Public endpoint
        body: JSON.stringify({
          attestationId: newAttestationId,
          ipCountry: geoData.country,
          ipRegion: geoData.region,
          ipCity: geoData.city,
          ipAddress: 'auto', // Backend will extract from X-Forwarded-For
          checkboxText:
            'I confirm that I am 18 years or older, a United States resident, understand that all currency values are in USD',
          userAgent: navigator.userAgent,
        }),
      });

      await StorageUtils.set('attestationId', newAttestationId);
      setAttestationId(newAttestationId);
      return newAttestationId;
    } catch (error) {
      console.error('Failed to log attestation:', error);
      return null;
    }
  };

  const handleGoogleSignIn = async () => {
    // Check if consent is accepted before proceeding (synchronous - OK before popup)
    if (!consentAccepted) {
      showToast(
        'Please accept the terms and confirm you meet the requirements to continue',
      );
      return;
    }

    setLoading(true);

    try {
      if (PlatformService.isNative()) {
        // Use AuthService for native platforms
        // Store consent for native auth (will be handled after auth completes)
        sessionStorage.setItem('consentAccepted', 'true');

        const result = await AuthService.signInWithGoogle();

        if (result.success && auth.currentUser) {
          // Consent will be recorded by auth state listener in AuthContext
          history.replace(getRedirectPath() || ROUTES.BUDGET_TRACKER_BUDGETS);
        } else {
          showToast(result.error || 'Google sign-in failed', true);
          sessionStorage.removeItem('consentAccepted');
        }
      } else {
        // Use Firebase Auth popup for web (more reliable for PWAs than redirect)
        // Open popup IMMEDIATELY on click to avoid popup blockers
        const result = await signInWithPopup(auth, provider);

        if (result.user) {
          // Store consent for auth state listener
          sessionStorage.setItem('consentAccepted', 'true');

          // Log attestation for non-US users AFTER successful sign-in
          if (userCountry !== 'US' && !attestationId) {
            await logAttestation();
          }

          // Navigation is handled by auth state change in AuthContext
          history.replace(getRedirectPath() || ROUTES.BUDGET_TRACKER_BUDGETS);
        }
      }
    } catch (error: unknown) {
      const authError = error as AuthError;
      console.error('Google sign-in error:', authError.code, authError.message);

      // Don't show error for user-cancelled actions
      if (authError.code !== 'auth/popup-closed-by-user') {
        showToast(getErrorMessage(authError), true);
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <IonPage className="login-page">
      <AppHeader />
      <IonContent fullscreen className="login-page__content">
        <div className="login-page__container">
          <IonCard className="login-page__card">
            <div className="login-page__header">
              <div className="login-page__logo">
                <img src="/logo.png" alt="Essential Budget Logo" />
              </div>
              <IonText>
                <h1 className="login-page__title">Essential Budget</h1>
                <FeaturesList variant="inline" color="#8AB4F8" />
                <p className="login-page__tagline">
                  Experience revolutionary budgeting where you maintain full
                  control, or let AI handle the complexity.
                </p>
              </IonText>

              {/* Desktop-only features section */}
              {/* <div className="login-page__desktop-features">
                <div className="feature-list">
                  <div className="feature-item">
                    <Icon ionIcon={sparklesOutline} />
                    <span>
                      AI intelligently matches your transactions to budget
                      events
                    </span>
                  </div>
                  <div className="feature-item">
                    <Icon ionIcon={checkmarkCircleOutline} />
                    <span>
                      Fine-tune your budget with an intuitive drag and drop
                      interface
                    </span>
                  </div>
                  <div className="feature-item">
                    <Icon ionIcon={shieldCheckmarkOutline} />
                    <span>
                      View your future running balances from paycheck to
                      paycheck
                    </span>
                  </div>
                  <div className="feature-item">
                    <Icon ionIcon={timeOutline} />
                    <span>
                      Manage your complete budget in just a few minutes each
                      week
                    </span>
                  </div>
                </div>
              </div> */}
            </div>

            <IonCardContent className="login-page__body">
              {/* Geo-Blocking Error (takes priority over all other messages) */}
              {geoBlockingError && (
                <IonCard color="danger" style={{ margin: '0 0 1rem 0' }}>
                  <IonCardContent style={{ padding: '1rem' }}>
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'flex-start',
                        gap: '0.75rem',
                      }}
                    >
                      <Icon
                        ionIcon={warningOutline}
                        size="24px"
                        style={{
                          marginTop: '2px',
                          flexShrink: 0,
                          color: 'black',
                        }}
                      />
                      <div style={{ flex: 1 }}>
                        <IonText color="dark">
                          <strong
                            style={{ display: 'block', marginBottom: '0.5rem' }}
                          >
                            Access Denied
                          </strong>
                          <p
                            style={{
                              margin: '0 0 0.75rem 0',
                              fontSize: '0.9rem',
                            }}
                          >
                            {geoBlockingError.message}. Your account has been
                            removed.
                          </p>
                          <p
                            style={{
                              margin: 0,
                              fontSize: '0.85rem',
                              opacity: 0.8,
                            }}
                          >
                            If you believe this is an error, please contact
                            support.
                          </p>
                        </IonText>
                      </div>
                    </div>
                  </IonCardContent>
                </IonCard>
              )}

              {/* Hide consent section if there's a geo-blocking error */}
              {!geoBlockingError && (
                <div className="login-page__consent-section">
                  {/* Geo-blocking notice for non-US users */}
                  {!geolocationLoading &&
                    userCountry &&
                    userCountry !== 'US' && (
                      <IonCard color="warning" style={{ margin: '0 0 1rem 0' }}>
                        <IonCardContent style={{ padding: '1rem' }}>
                          <div
                            style={{
                              display: 'flex',
                              alignItems: 'flex-start',
                              gap: '0.75rem',
                            }}
                          >
                            <Icon
                              ionIcon={warningOutline}
                              size="24px"
                              style={{
                                marginTop: '2px',
                                flexShrink: 0,
                              }}
                            />
                            <div style={{ flex: 1 }}>
                              <IonText>
                                <strong
                                  style={{
                                    display: 'block',
                                    marginBottom: '0.5rem',
                                  }}
                                >
                                  Non-US Location Detected
                                </strong>
                                <p style={{ margin: 0, fontSize: '0.9rem' }}>
                                  New signups are only available from the United
                                  States. If you are a US resident traveling
                                  abroad and already have an account, you may
                                  sign in. By checking the box below, you attest
                                  that you are a United States resident.
                                </p>
                              </IonText>
                            </div>
                          </div>
                        </IonCardContent>
                      </IonCard>
                    )}

                  {/* Combined Consent */}
                  <IonItem lines="none" className="login-page__consent-item">
                    <EBCheckbox
                      slot="start"
                      checked={consentAccepted}
                      onIonChange={(e) => setConsentAccepted(e.detail.checked)}
                      disabled={geolocationLoading}
                    />
                    <IonLabel className="ion-text-wrap">
                      <LegalText>
                        I confirm that I am <strong>18 years or older</strong>,
                        a <strong>United States resident</strong>, understand
                        that <strong>all currency values are in USD</strong>,
                        and accept the{' '}
                        <a
                          href="https://eb.app/terms-of-service.html"
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          Terms of Service
                        </a>
                        ,{' '}
                        <a
                          href="https://eb.app/privacy-policy.html"
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          Privacy Policy
                        </a>
                        , and{' '}
                        <a
                          href="https://eb.app/billing-policy.html"
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          Billing Policy
                        </a>
                        .
                      </LegalText>
                    </IonLabel>
                  </IonItem>

                  <LegalText className="login-page__updates-notice">
                    We'll occasionally send product updates and important
                    announcements related to EB App. You can unsubscribe at any
                    time.
                  </LegalText>
                </div>
              )}

              {/* Hide sign-in section if there's a geo-blocking error */}
              {!geoBlockingError && (
                <>
                  <div className="login-page__divider">Sign in</div>

                  <div className="login-page__sign-in-section">
                    <GoogleSignInButton
                      onClick={handleGoogleSignIn}
                      disabled={loading || geolocationLoading}
                      loading={loading || geolocationLoading}
                      size="large"
                      expand="block"
                      className="login-page__google-button"
                    />

                    {/* {PlatformService.supportsAppleSignIn() && (
                      <AppleSignInButton
                        onClick={handleAppleSignIn}
                        disabled={loading}
                        loading={loading}
                        size="large"
                        expand="block"
                        className="ion-margin-top"
                      />
                    )} */}
                  </div>
                </>
              )}
            </IonCardContent>

            {/* <div className="login-page__features">
              <div className="login-page__feature-list">
                <div className="login-page__feature-item">
                  <Icon ionIcon={sparklesOutline} />
                  <span>
                    AI intelligently matches your transactions to budget events
                  </span>
                </div>
                <div className="login-page__feature-item">
                  <Icon ionIcon={checkmarkCircleOutline} />
                  <span>
                    Fine-tune your budget with an intuitive drag and drop
                    interface
                  </span>
                </div>
                <div className="login-page__feature-item">
                  <Icon ionIcon={shieldCheckmarkOutline} />
                  <span>
                    View your future running balances from paycheck to paycheck
                  </span>
                </div>
                <div className="login-page__feature-item">
                  <Icon ionIcon={timeOutline} />
                  <span>
                    Manage your complete budget in just a few minutes each week
                  </span>
                </div>
              </div>
            </div> */}
          </IonCard>
        </div>
      </IonContent>
    </IonPage>
  );
};

export default LoginPage;
