import { initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider, getRedirectResult } from 'firebase/auth';
import { getStorage } from 'firebase/storage';

// Firebase configuration from environment variables
const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
};

// Initialize Firebase and Auth first
const app = initializeApp(firebaseConfig);
const auth = getAuth(app);

// Capture redirect result IMMEDIATELY at module load
// This must happen before React renders to catch the redirect
console.log('[Firebase Config] Checking for redirect result...');
const redirectResultPromise = getRedirectResult(auth)
  .then((result) => {
    if (result) {
      console.log('[Firebase Config] Redirect result captured:', result.user.uid);
    } else {
      console.log('[Firebase Config] No redirect result');
    }
    return result;
  })
  .catch((error) => {
    console.error('[Firebase Config] Redirect result error:', error);
    return null;
  });

// Google Auth Provider (kept for web fallback scenarios)
// Note: AuthService uses Capacitor plugin, but this provider
// may be needed for getRedirectResult() on web
const provider = new GoogleAuthProvider();
provider.setCustomParameters({
  prompt: 'select_account',
});

// Initialize Storage
const storage = getStorage(app);

// Connect to emulators in development (uncomment if using emulators)
// if (import.meta.env.DEV) {
//   connectAuthEmulator(auth, 'http://localhost:9099', { disableWarnings: true });
// }

export { auth, provider, storage, redirectResultPromise };
