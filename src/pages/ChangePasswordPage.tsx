import {
  IonContent,
  IonHeader,
  IonPage,
  IonTitle,
  IonToolbar,
  IonButton,
  IonItem,
  IonGrid,
  IonRow,
  IonCol,
  useIonToast,
  IonBackButton,
  IonButtons,
  IonNote,
  IonIcon,
} from '@ionic/react';
import { useState } from 'react';
import { useHistory } from 'react-router-dom';
import {
  updatePassword,
  AuthError,
  EmailAuthProvider,
  reauthenticateWithCredential,
} from 'firebase/auth';
import { auth } from '../firebase-config';
import { checkmarkCircle, closeCircle } from 'ionicons/icons';
import PasswordInput from '../components/PasswordInput';
import { KeyboardEvent } from 'react';
import { FirebaseError } from 'firebase/app';

const ChangePasswordPage: React.FC = () => {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showValidation, setShowValidation] = useState(false);
  const history = useHistory();
  const [present] = useIonToast();

  const passwordRequirements = {
    uppercase: /[A-Z]/,
    lowercase: /[a-z]/,
    number: /[0-9]/,
    special: /[!@#$%^&*(),.?":{}|<>]/,
    length: (pwd: string) => pwd.length >= 6 && pwd.length <= 50,
  };

  const validatePassword = (password: string) => {
    return {
      uppercase: passwordRequirements.uppercase.test(password),
      lowercase: passwordRequirements.lowercase.test(password),
      number: passwordRequirements.number.test(password),
      special: passwordRequirements.special.test(password),
      length: passwordRequirements.length(password),
    };
  };

  const isPasswordValid = (password: string) => {
    const validations = validatePassword(password);
    return Object.values(validations).every(Boolean);
  };

  const canUpdatePassword = () => {
    return (
      currentPassword &&
      newPassword &&
      confirmPassword &&
      isPasswordValid(newPassword) &&
      newPassword === confirmPassword
    );
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLIonInputElement>) => {
    if (e.key === 'Enter' && canUpdatePassword()) {
      handleUpdatePassword();
    }
  };

  const getErrorMessage = (error: AuthError) => {
    console.error('Firebase Auth Error Code:', error.code); // Temporary debug log

    switch (error.code) {
      case 'auth/invalid-credential':
        return 'Current password is incorrect. Please try again.';
      case 'auth/wrong-password':
        return 'Current password is incorrect. Please try again.';
      case 'auth/weak-password':
        return 'Please ensure your new password meets all requirements.';
      case 'auth/requires-recent-login':
        return 'For security, please enter your current password to continue.';
      case 'auth/too-many-requests':
        return 'Too many attempts. Please try again later.';
      case 'auth/network-request-failed':
        return 'Network error. Please check your connection and try again.';
      case 'auth/user-token-expired':
        return 'Your session has expired. Please log in again.';
      case 'auth/user-not-found':
        return 'User account not found. Please log in again.';
      case 'auth/invalid-login-credentials':
        return 'Current password is incorrect. Please try again.';
      default:
        return `Authentication error: ${error.code}. Please try again.`;
    }
  };

  const showToast = (message: string, isError: boolean = true) => {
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
  };

  const handleUpdatePassword = async () => {
    if (!auth.currentUser?.email) {
      showToast('No user is currently logged in.');
      return;
    }

    if (newPassword !== confirmPassword) {
      showToast('New passwords do not match.');
      return;
    }

    if (!isPasswordValid(newPassword)) {
      showToast('Please ensure your password meets all requirements.');
      return;
    }

    if (currentPassword === newPassword) {
      showToast('New password must be different from current password.');
      return;
    }

    try {
      const credential = EmailAuthProvider.credential(
        auth.currentUser.email,
        currentPassword,
      );
      await reauthenticateWithCredential(auth.currentUser, credential);
      await updatePassword(auth.currentUser, newPassword);

      showToast('Password updated successfully!', false);

      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setShowValidation(false);

      history.goBack();
    } catch (error) {
      if (error instanceof FirebaseError) {
        // Firebase Auth errors are a subset of FirebaseError
        showToast(getErrorMessage(error as AuthError));
      } else if (error instanceof Error) {
        showToast(error.message);
      } else {
        showToast('An unexpected error occurred');
      }
    }
  };

  const ValidationItem: React.FC<{ valid: boolean; text: string }> = ({
    valid,
    text,
  }) => (
    <div
      className="ion-margin-vertical"
      style={{ display: 'flex', alignItems: 'center', gap: '8px' }}
    >
      <IonIcon
        icon={valid ? checkmarkCircle : closeCircle}
        color={valid ? 'success' : 'medium'}
        style={{ fontSize: '1.2rem' }}
      />
      <IonNote color={valid ? 'success' : 'medium'}>{text}</IonNote>
    </div>
  );

  const validations = validatePassword(newPassword);

  return (
    <IonPage>
      <IonHeader>
        <IonToolbar>
          <IonButtons slot="start">
            <IonBackButton defaultHref="/" />
          </IonButtons>
          <IonTitle>Change Password</IonTitle>
        </IonToolbar>
      </IonHeader>
      <IonContent className="ion-padding account-mgmt-content">
        <IonGrid>
          <IonRow>
            <IonCol>
              <IonItem>
                <PasswordInput
                  value={currentPassword}
                  onInput={setCurrentPassword}
                  label="Current Password"
                  onKeyDown={handleKeyDown}
                />
              </IonItem>
              <IonItem>
                <PasswordInput
                  value={newPassword}
                  onInput={(value) => {
                    setNewPassword(value);
                    setShowValidation(true);
                  }}
                  label="New Password"
                  showValidation={showValidation}
                  onKeyDown={handleKeyDown}
                />
              </IonItem>
              {showValidation && (
                <div className="ion-padding">
                  <ValidationItem
                    valid={validations.uppercase}
                    text="One uppercase letter"
                  />
                  <ValidationItem
                    valid={validations.lowercase}
                    text="One lowercase letter"
                  />
                  <ValidationItem
                    valid={validations.number}
                    text="One number"
                  />
                  <ValidationItem
                    valid={validations.special}
                    text="One special character (!@#$%^&*(),.?{}|<>)"
                  />
                  <ValidationItem
                    valid={validations.length}
                    text="Between 6 and 50 characters"
                  />
                </div>
              )}
              <IonItem>
                <PasswordInput
                  value={confirmPassword}
                  onInput={setConfirmPassword}
                  label="Confirm New Password"
                  onKeyDown={handleKeyDown}
                />
              </IonItem>
              {confirmPassword && newPassword !== confirmPassword && (
                <IonNote color="danger" className="ion-padding">
                  Passwords do not match
                </IonNote>
              )}
              <IonButton
                expand="block"
                className="ion-margin-top"
                disabled={!canUpdatePassword()}
                onClick={handleUpdatePassword}
              >
                Update Password
              </IonButton>
            </IonCol>
          </IonRow>
        </IonGrid>
      </IonContent>
    </IonPage>
  );
};

export default ChangePasswordPage;
