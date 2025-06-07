import {
  IonContent,
  IonHeader,
  IonPage,
  IonTitle,
  IonToolbar,
  IonButton,
  IonItem,
  IonLabel,
  IonInput,
  IonGrid,
  IonRow,
  IonCol,
  useIonToast,
} from '@ionic/react';
import { useState } from 'react';
import { useHistory } from 'react-router-dom';
import { sendPasswordResetEmail } from 'firebase/auth';
import { auth } from '../firebase-config';
import { FirebaseError } from 'firebase/app';

const ForgotPasswordPage: React.FC = () => {
  const [email, setEmail] = useState('');
  const history = useHistory();
  const [present] = useIonToast();

  const showToast = (message: string, isError: boolean = false) => {
    present({
      message,
      duration: 3000,
      position: 'bottom',
      color: isError ? 'danger' : 'success',
    });
  };

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await sendPasswordResetEmail(auth, email);
      showToast('Password reset email sent! Please check your inbox.');
      // Clear the email field after successful submission
      setEmail('');
      // Optionally redirect to login page after a short delay
      setTimeout(() => {
        history.push('/login');
      }, 3000);
    } catch (error) {
      if (error instanceof FirebaseError) {
        showToast(error.message, true);
      } else if (error instanceof Error) {
        showToast(error.message, true);
      } else {
        showToast('An unexpected error occurred', true);
      }
    }
  };

  return (
    <IonPage>
      <IonHeader>
        <IonToolbar>
          <IonTitle>Reset Password</IonTitle>
        </IonToolbar>
      </IonHeader>
      <IonContent className="ion-padding">
        <IonGrid>
          <IonRow>
            <IonCol>
              <p className="ion-text-center">
                Enter your email address and we&apos;ll send you a link to reset
                your password.
              </p>
              <form onSubmit={handleResetPassword}>
                <IonItem>
                  <IonLabel position="stacked">Email</IonLabel>
                  <IonInput
                    type="email"
                    value={email}
                    onIonInput={(e) => setEmail(e.detail.value!)}
                    required
                    clearInput={true}
                  />
                </IonItem>
                <IonButton
                  expand="block"
                  type="submit"
                  className="ion-margin-top"
                  disabled={!email}
                >
                  Send Reset Link
                </IonButton>
              </form>
              <IonButton
                expand="block"
                fill="clear"
                className="ion-margin-top"
                onClick={() => history.push('/login')}
              >
                Back to Login
              </IonButton>
            </IonCol>
          </IonRow>
        </IonGrid>
      </IonContent>
    </IonPage>
  );
};

export default ForgotPasswordPage;
