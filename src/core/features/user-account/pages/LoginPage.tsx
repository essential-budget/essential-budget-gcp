import {
  IonContent,
  IonHeader,
  IonPage,
  IonToolbar,
  IonGrid,
  IonRow,
  IonCol,
  useIonToast,
  IonText,
  IonButtons,
  IonCheckbox,
  IonItem,
  IonLabel,
} from '@ionic/react';
import { useState, useEffect, useCallback } from 'react';
import { useHistory } from 'react-router-dom';
import {
  getRedirectResult,
  signInWithPopup,
  signInWithRedirect,
  AuthError,
} from 'firebase/auth';
import { auth, provider } from '@/core/config/firebase-config';
import { ThemeToggle } from '@/core/components/ThemeToggle';
import { AuthService } from '@/core/features/user-account/services/AuthService';
import { PlatformService } from '@/core/features/platform/services/PlatformService';
import { ROUTES } from '@/core/features/app/Routes';
import GoogleSignInButton from '@/core/features/user-account/components/GoogleSignInButton';
// import AppleSignInButton from '@/core/features/user-account/components/AppleSignInButton';

const LoginPage: React.FC = () => {
  const [loading, setLoading] = useState(false);
  const [termsAccepted, setTermsAccepted] = useState(false);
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
        if (result) {
          console.log('Redirect result success:', result.user.email);
          showToast('Signed in successfully!', false);
          history.push(ROUTES.BUDGET_TRACKER_PLANNER);
        }
      } catch (error: any) {
        console.error('Redirect result error:', error);
        showToast(error.message || 'Authentication failed');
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
    // Check if terms are accepted before proceeding
    if (!termsAccepted) {
      showToast(
        'Please accept our Terms of Service and Privacy Policy to continue',
      );
      return;
    }

    setLoading(true);

    try {
      if (PlatformService.isNative()) {
        // Use AuthService for native platforms
        console.log('Using AuthService for native platform');
        const result = await AuthService.signInWithGoogle();

        if (result.success) {
          showToast('Signed in with Google!', false);
          history.push(ROUTES.BUDGET_TRACKER_PLANNER);
        } else {
          showToast(result.error || 'Google sign-in failed');
        }
      } else {
        // Use Firebase Auth for web - popup with redirect fallback
        console.log('Using Firebase Auth for web platform');
        try {
          // Try popup first
          await signInWithPopup(auth, provider);
          console.log('Popup signin successful');
          history.push(ROUTES.BUDGET_TRACKER_PLANNER);
        } catch (error) {
          const authError = error as AuthError;
          console.log('Popup failed:', authError.code);

          if (authError.code === 'auth/popup-blocked') {
            console.log('Popup blocked, trying redirect');
            await signInWithRedirect(auth, provider);
            // Don't navigate here - redirect will handle it
          } else {
            showToast(getErrorMessage(authError));
          }
        }
      }
    } catch (error: any) {
      console.error('Google sign-in error:', error);
      showToast(error.message || 'Google sign-in failed');
    } finally {
      setLoading(false);
    }
  };

  const handleAppleSignIn = async () => {
    // Check if terms are accepted before proceeding
    if (!termsAccepted) {
      showToast(
        'Please accept our Terms of Service and Privacy Policy to continue',
      );
      return;
    }

    setLoading(true);
    try {
      const result = await AuthService.signInWithApple();

      if (result.success) {
        showToast('Signed in with Apple!', false);
        history.push(ROUTES.BUDGET_TRACKER_PLANNER);
      } else {
        showToast(result.error || 'Apple sign-in failed');
      }
    } catch (error: any) {
      console.error('Apple sign-in error:', error);
      showToast(error.message || 'Apple sign-in failed');
    }
    setLoading(false);
  };

  return (
    <IonPage>
      <IonHeader>
        <IonToolbar>
          {/* <IonTitle>Sign In</IonTitle> */}
          <IonButtons slot="end">
            <ThemeToggle />
          </IonButtons>
        </IonToolbar>
      </IonHeader>
      <IonContent className="ion-padding account-mgmt-content">
        <IonGrid>
          <IonRow>
            <IonCol>
              <div className="ion-text-center ion-margin-vertical">
                <IonText>
                  <h2>Welcome to the Easiest Budget!</h2>
                  <p>Sign in to access your personal budgets</p>
                </IonText>
              </div>

              {/* Terms and Privacy Policy Consent */}
              <IonItem lines="none" className="ion-margin-bottom">
                <IonCheckbox
                  slot="start"
                  checked={termsAccepted}
                  onIonChange={(e) => setTermsAccepted(e.detail.checked)}
                />
                <IonLabel className="ion-text-wrap">
                  <IonText style={{ fontSize: '14px' }}>
                    By signing in, you agree to our{' '}
                    <a
                      href="https://eb.app/terms-of-service.html"
                      target="_blank"
                      rel="noopener noreferrer"
                      style={{
                        color: 'var(--ion-color-primary)',
                        textDecoration: 'underline',
                      }}
                    >
                      Terms of Service
                    </a>{' '}
                    and{' '}
                    <a
                      href="https://eb.app/privacy-policy.html"
                      target="_blank"
                      rel="noopener noreferrer"
                      style={{
                        color: 'var(--ion-color-primary)',
                        textDecoration: 'underline',
                      }}
                    >
                      Privacy Policy
                    </a>
                    .
                  </IonText>
                </IonLabel>
              </IonItem>

              <GoogleSignInButton
                onClick={handleGoogleSignIn}
                disabled={loading}
                loading={loading}
                size="large"
                expand="block"
                className="ion-margin-top"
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
            </IonCol>
          </IonRow>
        </IonGrid>
      </IonContent>
    </IonPage>
  );
};

export default LoginPage;
