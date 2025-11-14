import {
  IonContent,
  IonPage,
  useIonToast,
  IonText,
  IonCheckbox,
  IonItem,
  IonLabel,
  IonIcon,
  IonCard,
  IonCardContent,
} from '@ionic/react';
import {
  checkmarkCircleOutline,
  shieldCheckmarkOutline,
  sparklesOutline,
  timeOutline,
  warningOutline,
} from 'ionicons/icons';
import { useState, useEffect, useCallback } from 'react';
import { useHistory, useLocation } from 'react-router-dom';
import { signInWithRedirect, AuthError } from 'firebase/auth';
import { auth, provider } from '@/core/config/firebase-config';
import { AuthService } from '@/core/features/user-account/services/AuthService';
import { useAuth } from '@/core/features/user-account/contexts/AuthContext';
import AppHeader from '@/core/components/AppHeader/AppHeader';
import { PlatformService } from '@/core/features/platform/services/PlatformService';
import { ROUTES } from '@/core/features/app/Routes';
import GoogleSignInButton from '@/core/features/user-account/components/GoogleSignInButton';
import { buildApiUrl } from '@/config/api';
import { StorageUtils } from '@/core/utils/StorageUtils';
// import AppleSignInButton from '@/core/features/user-account/components/AppleSignInButton';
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
  const [present] = useIonToast();
  const { user } = useAuth();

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
        position: 'bottom',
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

  // Fetch user's geolocation on mount
  useEffect(() => {
    const fetchGeolocation = async () => {
      try {
        const response = await fetch(buildApiUrl('/api/geolocation'));
        const data = await response.json();
        setUserCountry(data.country);

        // Check Capacitor Preferences for existing attestation ID
        const storedAttestationId = await StorageUtils.get('attestationId');
        if (storedAttestationId) {
          setAttestationId(storedAttestationId);
        }
      } catch (error) {
        console.error('Failed to fetch geolocation:', error);
        // Default to US if geolocation fails (fail-open approach)
        setUserCountry('US');
      } finally {
        setGeolocationLoading(false);
      }
    };

    fetchGeolocation();
  }, []);

  const dismissGeoBlockingError = useCallback(async () => {
    setGeoBlockingError(null);
    await StorageUtils.remove('geoBlockingError');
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
      const geoResponse = await fetch(buildApiUrl('/api/geolocation'));
      const geoData = await geoResponse.json();

      await fetch(buildApiUrl('/api/geolocation/attest'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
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
    // Check if consent is accepted before proceeding
    if (!consentAccepted) {
      showToast(
        'Please accept the terms and confirm you meet the requirements to continue',
      );
      return;
    }

    // For non-US users, log attestation before sign-in
    if (userCountry !== 'US' && !attestationId) {
      const newAttestationId = await logAttestation();
      if (!newAttestationId) {
        showToast('Failed to verify location. Please try again.', true);
        return;
      }
    }

    setLoading(true);

    try {
      if (PlatformService.isNative()) {
        // Use AuthService for native platforms
        console.log('Using AuthService for native platform');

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
        // Use Firebase Auth redirect for web (avoids COOP warnings from popups)
        console.log('Using Firebase Auth redirect for web platform');
        try {
          // Store consent state for redirect flow
          sessionStorage.setItem('consentAccepted', 'true');
          await signInWithRedirect(auth, provider);
          // Navigation happens after redirect in useEffect
        } catch (error) {
          const authError = error as AuthError;
          console.error('Redirect failed:', authError.code);
          showToast(getErrorMessage(authError), true);
        }
      }
    } catch (error: any) {
      console.error('Google sign-in error:', error);
      showToast(error.message || 'Google sign-in failed', true);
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
                <p className="login-page__subtitle">
                  Your AI-Powered Budget Assistant
                </p>
                <p className="login-page__tagline">
                  Experience revolutionary budgeting where AI handles the
                  complexity, while you maintain full control
                </p>
              </IonText>

              {/* Desktop-only features section */}
              <div className="login-page__desktop-features">
                <div className="feature-list">
                  <div className="feature-item">
                    <IonIcon icon={sparklesOutline} />
                    <span>
                      AI intelligently matches your transactions to budget
                      events
                    </span>
                  </div>
                  <div className="feature-item">
                    <IonIcon icon={checkmarkCircleOutline} />
                    <span>
                      Fine-tune your budget with an intuitive drag and drop
                      interface
                    </span>
                  </div>
                  <div className="feature-item">
                    <IonIcon icon={shieldCheckmarkOutline} />
                    <span>
                      View your future running balances from paycheck to
                      paycheck
                    </span>
                  </div>
                  <div className="feature-item">
                    <IonIcon icon={timeOutline} />
                    <span>
                      Manage your complete budget in just a few minutes each
                      week
                    </span>
                  </div>
                </div>
              </div>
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
                      <IonIcon
                        icon={warningOutline}
                        style={{
                          fontSize: '24px',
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

              {/* Beta Warning */}
              {!geoBlockingError && (
                <IonCard color="warning" style={{ margin: '0 0 1rem 0' }}>
                  <IonCardContent style={{ padding: '1rem' }}>
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'flex-start',
                        gap: '0.75rem',
                      }}
                    >
                      <IonIcon
                        icon={warningOutline}
                        style={{
                          fontSize: '24px',
                          marginTop: '2px',
                          flexShrink: 0,
                        }}
                      />
                      <div style={{ flex: 1 }}>
                        <IonText>
                          <strong
                            style={{ display: 'block', marginBottom: '0.5rem' }}
                          >
                            Beta Software Notice
                          </strong>
                          <p style={{ margin: 0, fontSize: '0.9rem' }}>
                            This is beta software under active development. All
                            user data will be deleted before the official
                            launch. Please do not rely on this service for
                            critical financial planning during the beta period.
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
                            <IonIcon
                              icon={warningOutline}
                              style={{
                                fontSize: '24px',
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
                    <IonCheckbox
                      slot="start"
                      checked={consentAccepted}
                      onIonChange={(e) => setConsentAccepted(e.detail.checked)}
                      disabled={geolocationLoading}
                    />
                    <IonLabel className="ion-text-wrap">
                      <IonText>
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
                      </IonText>
                    </IonLabel>
                  </IonItem>
                </div>
              )}

              {/* Hide sign-in section if there's a geo-blocking error */}
              {!geoBlockingError && (
                <>
                  <div className="login-page__divider">Sign in with</div>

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

            <div className="login-page__features">
              <div className="login-page__feature-list">
                <div className="login-page__feature-item">
                  <IonIcon icon={sparklesOutline} />
                  <span>
                    AI intelligently matches your transactions to budget events
                  </span>
                </div>
                <div className="login-page__feature-item">
                  <IonIcon icon={checkmarkCircleOutline} />
                  <span>
                    Fine-tune your budget with an intuitive drag and drop
                    interface
                  </span>
                </div>
                <div className="login-page__feature-item">
                  <IonIcon icon={shieldCheckmarkOutline} />
                  <span>
                    View your future running balances from paycheck to paycheck
                  </span>
                </div>
                <div className="login-page__feature-item">
                  <IonIcon icon={timeOutline} />
                  <span>
                    Manage your complete budget in just a few minutes each week
                  </span>
                </div>
              </div>
            </div>
          </IonCard>
        </div>
      </IonContent>
    </IonPage>
  );
};

export default LoginPage;
