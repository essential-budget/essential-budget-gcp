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
  IonText,
  IonNote,
  IonIcon,
  IonButtons,
} from '@ionic/react';
import { useState, useEffect, useCallback } from 'react';
import { useHistory } from 'react-router-dom';
import {
  signInWithEmailAndPassword,
  signInWithPopup,
  signInWithRedirect,
  getRedirectResult,
  createUserWithEmailAndPassword,
  AuthError,
} from 'firebase/auth';
import { auth, provider } from '../firebase-config';
import { checkmarkCircle, closeCircle } from 'ionicons/icons';
import PasswordInput from '../components/PasswordInput';
import { ThemeToggle } from '@/components/ThemeToggle';
import { FirebaseError } from 'firebase/app';

const LoginPage: React.FC = () => {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [isSignUp, setIsSignUp] = useState(false);
  const [showValidation, setShowValidation] = useState(false);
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
    setEmail('');
    setPassword('');
    setIsSignUp(false);
    setShowValidation(false);
  }, []);

  useEffect(() => {
    const handleRedirectResult = async () => {
      try {
        const result = await getRedirectResult(auth);
        if (result) {
          history.push('/planner');
        }
      } catch (error) {
        showToast(getErrorMessage(error as AuthError));
      }
    };

    handleRedirectResult();
  }, [history, showToast]);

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

  const getErrorMessage = (error: AuthError) => {
    switch (error.code) {
      case 'auth/invalid-credential':
        return 'Invalid email or password. Please try again.';
      case 'auth/invalid-email':
        return 'Please enter a valid email address.';
      case 'auth/user-not-found':
        return 'No account found with this email. Please sign up.';
      case 'auth/wrong-password':
        return 'Incorrect password. Please try again.';
      case 'auth/email-already-in-use':
        return 'An account with this email already exists.';
      case 'auth/weak-password':
        return 'Please ensure your password meets all requirements.';
      case 'auth/network-request-failed':
        return 'Network error. Please check your connection.';
      case 'auth/too-many-requests':
        return 'Too many failed attempts. Please try again later.';
      case 'auth/popup-closed-by-user':
        return 'Google sign-in was cancelled.';
      case 'auth/popup-blocked':
        return 'Popup was blocked by your browser. Trying redirect sign-in...';
      case 'auth/redirect-cancelled-by-user':
        return 'Sign-in was cancelled.';
      case 'auth/redirect-operation-pending':
        return 'Please wait while we complete the sign-in process...';
      default:
        return 'An error occurred. Please try again.';
    }
  };

  const handleEmailAuth = async () => {
    if (isSignUp && !isPasswordValid(password)) {
      showToast('Please ensure your password meets all requirements.');
      return;
    }

    try {
      if (isSignUp) {
        await createUserWithEmailAndPassword(auth, email, password);
        showToast('Account created successfully!', false);
      } else {
        await signInWithEmailAndPassword(auth, email, password);
      }
      setEmail('');
      setPassword('');
      history.push('/planner');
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

  const handleGoogleSignIn = async () => {
    try {
      await signInWithPopup(auth, provider);
      history.push('/planner');
    } catch (error) {
      if ((error as AuthError).code === 'auth/popup-blocked') {
        try {
          await signInWithRedirect(auth, provider);
        } catch (redirectError) {
          showToast(getErrorMessage(redirectError as AuthError));
        }
      } else {
        showToast(getErrorMessage(error as AuthError));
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

  const validations = validatePassword(password);

  return (
    <IonPage>
      <IonHeader>
        <IonToolbar>
          <IonTitle>{isSignUp ? 'Sign Up' : 'Login'}</IonTitle>
          <IonButtons slot="end">
            <ThemeToggle />
          </IonButtons>
        </IonToolbar>
      </IonHeader>
      <IonContent className="ion-padding">
        <IonGrid>
          <IonRow>
            <IonCol>
              <IonItem>
                <IonLabel position="stacked">Email</IonLabel>
                <IonInput
                  type="email"
                  value={email}
                  onIonInput={(e) => setEmail(e.detail.value!)}
                  clearInput={true}
                />
              </IonItem>
              <IonItem>
                <PasswordInput
                  value={password}
                  onInput={(value) => {
                    setPassword(value);
                    if (isSignUp) {
                      setShowValidation(true);
                    }
                  }}
                  onKeyDown={(e) => {
                    if (
                      e.key === 'Enter' &&
                      email &&
                      password &&
                      (!isSignUp || isPasswordValid(password))
                    ) {
                      handleEmailAuth();
                    }
                  }}
                  label="Password"
                  showValidation={isSignUp && showValidation}
                />
              </IonItem>
              {!isSignUp && (
                <div className="ion-text-end ion-padding-top">
                  <IonText
                    color="primary"
                    style={{ cursor: 'pointer' }}
                    onClick={() => history.push('/forgot-password')}
                  >
                    Forgot Password?
                  </IonText>
                </div>
              )}
              {isSignUp && showValidation && (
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
              <IonButton
                expand="block"
                className="ion-margin-top"
                onClick={handleEmailAuth}
                disabled={
                  !email ||
                  !password ||
                  (isSignUp && !isPasswordValid(password))
                }
              >
                {isSignUp ? 'Sign Up' : 'Login'}
              </IonButton>
              <IonButton
                expand="block"
                color="secondary"
                className="ion-margin-top"
                onClick={handleGoogleSignIn}
              >
                Sign in with Google
              </IonButton>
              <IonButton
                expand="block"
                fill="clear"
                className="ion-margin-top"
                onClick={() => {
                  setIsSignUp(!isSignUp);
                  setShowValidation(false);
                  setPassword('');
                  setEmail('');
                }}
              >
                {isSignUp
                  ? 'Already have an account? Login'
                  : "Don't have an account? Sign Up"}
              </IonButton>
            </IonCol>
          </IonRow>
        </IonGrid>
      </IonContent>
    </IonPage>
  );
};

export default LoginPage;
