import React, { useEffect, useState } from 'react';
import { useHistory, useLocation } from 'react-router-dom';
import {
  IonContent,
  IonPage,
  IonCard,
  IonCardContent,
  IonCardHeader,
  IonCardTitle,
  IonButton,
  IonText,
  IonIcon,
  IonGrid,
  IonRow,
  IonCol,
  IonToast,
} from '@ionic/react';
import { signInWithPopup } from 'firebase/auth';
import { auth, provider } from '@/core/config/firebase-config';
import { useAuth } from '../contexts/AuthContext';
import { logoGoogle, shieldCheckmark } from 'ionicons/icons';

const LoginPage: React.FC = () => {
  const history = useHistory();
  const location = useLocation<{ from: { pathname: string } }>();
  const { user, isAdmin, error } = useAuth();
  const [isLoading, setIsLoading] = useState(false);
  const [showErrorToast, setShowErrorToast] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);

  const from = location.state?.from?.pathname || '/';

  useEffect(() => {
    if (user && isAdmin) {
      history.replace(from);
    }
  }, [user, isAdmin, history, from]);

  useEffect(() => {
    if (error) {
      setLoginError(error);
      setShowErrorToast(true);
    }
  }, [error]);

  const handleGoogleSignIn = async () => {
    setIsLoading(true);
    setLoginError(null);

    try {
      const result = await signInWithPopup(auth, provider);
      if (result.user) {
        // Auth context will handle admin check and redirect
        console.log('Signed in successfully');
      }
    } catch (error) {
      console.error('Error signing in with Google:', error);
      const errorMessage = error instanceof Error ? error.message : 'Failed to sign in. Please try again.';
      setLoginError(errorMessage);
      setShowErrorToast(true);
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <IonPage>
      <IonContent className="ion-padding" fullscreen>
        <IonGrid style={{ height: '100%' }}>
          <IonRow className="ion-align-items-center ion-justify-content-center" style={{ height: '100%' }}>
            <IonCol size="12" sizeMd="6" sizeLg="4">
              <IonCard>
                <IonCardHeader>
                  <div style={{ textAlign: 'center', marginBottom: '1rem' }}>
                    <IonIcon
                      icon={shieldCheckmark}
                      style={{
                        fontSize: '4rem',
                        color: 'var(--ion-color-primary)'
                      }}
                    />
                  </div>
                  <IonCardTitle className="ion-text-center">
                    Admin Dashboard
                  </IonCardTitle>
                </IonCardHeader>
                <IonCardContent>
                  <IonText color="medium">
                    <p className="ion-text-center">
                      Sign in with your authorized Google account to access the admin dashboard.
                    </p>
                  </IonText>

                  <IonButton
                    expand="block"
                    size="large"
                    onClick={handleGoogleSignIn}
                    disabled={isLoading}
                    style={{ marginTop: '2rem' }}
                  >
                    <IonIcon slot="start" icon={logoGoogle} />
                    {isLoading ? 'Signing in...' : 'Sign in with Google'}
                  </IonButton>

                  <IonText color="medium">
                    <p className="ion-text-center" style={{ marginTop: '1rem', fontSize: '0.875rem' }}>
                      Access is restricted to authorized administrators only.
                    </p>
                  </IonText>
                </IonCardContent>
              </IonCard>
            </IonCol>
          </IonRow>
        </IonGrid>

        <IonToast
          isOpen={showErrorToast}
          onDidDismiss={() => setShowErrorToast(false)}
          message={loginError || error || 'An error occurred'}
          duration={5000}
          color="danger"
          position="top"
        />
      </IonContent>
    </IonPage>
  );
};

export default LoginPage;