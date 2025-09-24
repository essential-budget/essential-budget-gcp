import { initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider } from 'firebase/auth';
import {
  getFirestore,
  // initializeFirestore,
  // persistentLocalCache,
  // persistentMultipleTabManager,
} from 'firebase/firestore';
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

// Google Auth Provider (kept for web fallback scenarios)
// Note: AuthService uses Capacitor plugin, but this provider
// may be needed for getRedirectResult() on web
const provider = new GoogleAuthProvider();
provider.setCustomParameters({
  prompt: 'select_account',
});

// Initialize Firestore with optional database ID from environment
// If databaseId is not specified, it defaults to '(default)'
const databaseId = import.meta.env.VITE_FIREBASE_DATABASE_ID;
const db = databaseId
  ? getFirestore(app, databaseId)
  : getFirestore(app);

// Initialize Storage
const storage = getStorage(app);

// Alternative with persistent cache (uncomment if you want offline support):
// const db = initializeFirestore(app, {
//   localCache: persistentLocalCache({
//     tabManager: persistentMultipleTabManager(),
//   }),
// });

// Connect to emulators in development (uncomment if using emulators)
// if (import.meta.env.DEV) {
//   connectFirestoreEmulator(db, 'localhost', 8080);
//   connectAuthEmulator(auth, 'http://localhost:9099', { disableWarnings: true });
// }

export { auth, provider, db, storage };
