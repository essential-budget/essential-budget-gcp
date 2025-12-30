import { initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  getRedirectResult,
  connectAuthEmulator,
} from 'firebase/auth';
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

// Connect to Firebase Auth Emulator for E2E tests
if (import.meta.env.VITE_USE_FIREBASE_EMULATOR === 'true') {
  console.log('[Firebase Config] Connecting to Auth Emulator at localhost:9099');
  connectAuthEmulator(auth, 'http://localhost:9099', { disableWarnings: true });
}

// Capture redirect result IMMEDIATELY at module load
// This must happen before React renders to catch the redirect
console.log('[Firebase Config] Checking for redirect result...');

/**
 * Handle the "missing initial state" error from Firebase Auth.
 * This occurs when:
 * 1. User started signInWithRedirect
 * 2. sessionStorage was cleared (PWA reinstall, cache clear, etc.)
 * 3. URL still has Firebase auth params but no matching state
 *
 * Fix: Clear the URL params and reload to allow fresh login.
 */
function handleMissingStateError(): void {
  console.warn('[Firebase Config] Handling missing initial state - cleaning URL and reloading');

  // Remove auth-related URL parameters
  const url = new URL(window.location.href);
  const paramsToRemove = ['apiKey', 'oobCode', 'mode', 'lang', 'tenantId', 'state'];
  let hadParams = false;

  paramsToRemove.forEach(param => {
    if (url.searchParams.has(param)) {
      url.searchParams.delete(param);
      hadParams = true;
    }
  });

  // Also check for hash fragments that Firebase uses
  if (url.hash && url.hash.includes('state=')) {
    url.hash = '';
    hadParams = true;
  }

  if (hadParams) {
    // Redirect to clean URL
    window.location.href = url.toString();
  } else {
    // No params to clean, just reload
    window.location.reload();
  }
}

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

    // Handle the specific "missing initial state" error
    const errorMessage = error?.message || '';
    if (errorMessage.includes('missing initial state') ||
        errorMessage.includes('Unable to process request')) {
      handleMissingStateError();
      // Page will reload, but return null to satisfy TypeScript
    }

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

export { auth, provider, storage, redirectResultPromise };
