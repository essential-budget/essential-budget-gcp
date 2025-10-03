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
  checkmarkCircle,
  shieldCheckmark,
  sparklesOutline,
  time,
  warningOutline,
} from 'ionicons/icons';
import { useState, useEffect, useCallback } from 'react';
import { useHistory } from 'react-router-dom';
import {
  getRedirectResult,
  signInWithPopup,
  signInWithRedirect,
  AuthError,
} from 'firebase/auth';
import { auth, provider } from '@/core/config/firebase-config';
import { AuthService } from '@/core/features/user-account/services/AuthService';
import AppHeader from '@/core/components/AppHeader/AppHeader';
import { PlatformService } from '@/core/features/platform/services/PlatformService';
import { ROUTES } from '@/core/features/app/Routes';
import { ConsentManager } from '@/features/legal-compliance';
import GoogleSignInButton from '@/core/features/user-account/components/GoogleSignInButton';
// import AppleSignInButton from '@/core/features/user-account/components/AppleSignInButton';
import './LoginPage.scss';

const LoginPage: React.FC = () => {
  const [loading, setLoading] = useState(false);
  const [consentAccepted, setConsentAccepted] = useState(false);
  const history = useHistory();
  const [present] = useIonToast();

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

  useEffect(() => {
    const handleRedirectResult = async () => {
      try {
        const result = await getRedirectResult(auth);
        if (result && result.user) {
          // Record consent for redirect flow
          // Note: We need to retrieve the consent state from session storage
          // since the component state is lost during redirect
          const storedConsentAccepted =
            sessionStorage.getItem('consentAccepted') === 'true';

          if (storedConsentAccepted) {
            await ConsentManager.recordInitialConsent(
              result.user.uid,
              true, // termsAccepted
              true, // privacyAccepted
              true, // isOver18
            );
          }

          // Clear session storage
          sessionStorage.removeItem('consentAccepted');

          history.push(ROUTES.BUDGET_TRACKER_PLANNER);
        }
      } catch (error: any) {
        console.error('Redirect result error:', error);
        showToast(error.message || 'Authentication failed', true);
      }
    };
    handleRedirectResult();
  }, [history, showToast]);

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

  const handleGoogleSignIn = async () => {
    // Check if consent is accepted before proceeding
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
        console.log('Using AuthService for native platform');
        const result = await AuthService.signInWithGoogle();

        if (result.success && auth.currentUser) {
          // Record consent
          await ConsentManager.recordInitialConsent(
            auth.currentUser.uid,
            true, // termsAccepted
            true, // privacyAccepted
            true, // isOver18
          );
          history.push(ROUTES.BUDGET_TRACKER_PLANNER);
        } else {
          showToast(result.error || 'Google sign-in failed', true);
        }
      } else {
        // Use Firebase Auth for web - popup with redirect fallback
        console.log('Using Firebase Auth for web platform');
        try {
          // Try popup first
          const result = await signInWithPopup(auth, provider);
          console.log('Popup signin successful');

          // Record consent
          if (result.user) {
            await ConsentManager.recordInitialConsent(
              result.user.uid,
              true, // termsAccepted
              true, // privacyAccepted
              true, // isOver18
            );
          }

          history.push(ROUTES.BUDGET_TRACKER_PLANNER);
        } catch (error) {
          const authError = error as AuthError;
          console.log('Popup failed:', authError.code);

          if (authError.code === 'auth/popup-blocked') {
            console.log('Popup blocked, trying redirect');
            // Store consent state for redirect flow
            sessionStorage.setItem('consentAccepted', 'true');
            await signInWithRedirect(auth, provider);
            // Don't navigate here - redirect will handle it
          } else {
            showToast(getErrorMessage(authError), true);
          }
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
                    <IonIcon icon={checkmarkCircle} />
                    <span>
                      Fine-tune your budget with an intuitive drag and drop
                      interface
                    </span>
                  </div>
                  <div className="feature-item">
                    <IonIcon icon={shieldCheckmark} />
                    <span>
                      View your future running balances from paycheck to
                      paycheck
                    </span>
                  </div>
                  <div className="feature-item">
                    <IonIcon icon={time} />
                    <span>
                      Manage your complete budget in just a few minutes each
                      week
                    </span>
                  </div>
                </div>
              </div>
            </div>

            <IonCardContent className="login-page__body">
              {/* Beta Warning */}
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
                          user data will be deleted before the official launch.
                          Please do not rely on this service for critical
                          financial planning during the beta period.
                        </p>
                      </IonText>
                    </div>
                  </div>
                </IonCardContent>
              </IonCard>

              <div className="login-page__consent-section">
                {/* Combined Consent */}
                <IonItem lines="none" className="login-page__consent-item">
                  <IonCheckbox
                    slot="start"
                    checked={consentAccepted}
                    onIonChange={(e) => setConsentAccepted(e.detail.checked)}
                  />
                  <IonLabel className="ion-text-wrap">
                    <IonText>
                      I confirm that I am <strong>18 years or older</strong>,
                      accessing this service from{' '}
                      <strong>within the United States</strong>, and accept the{' '}
                      <a
                        href="https://eb.app/terms-of-service.html"
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        Terms of Service
                      </a>{' '}
                      and{' '}
                      <a
                        href="https://eb.app/privacy-policy.html"
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        Privacy Policy
                      </a>
                    </IonText>
                  </IonLabel>
                </IonItem>
              </div>

              <div className="login-page__divider">Sign in with</div>

              <div className="login-page__sign-in-section">
                <GoogleSignInButton
                  onClick={handleGoogleSignIn}
                  disabled={loading}
                  loading={loading}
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
                  <IonIcon icon={checkmarkCircle} />
                  <span>
                    Fine-tune your budget with an intuitive drag and drop
                    interface
                  </span>
                </div>
                <div className="login-page__feature-item">
                  <IonIcon icon={shieldCheckmark} />
                  <span>
                    View your future running balances from paycheck to paycheck
                  </span>
                </div>
                <div className="login-page__feature-item">
                  <IonIcon icon={time} />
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
