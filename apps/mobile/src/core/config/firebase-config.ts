import { initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider } from 'firebase/auth';
import {
  getFirestore,
  // initializeFirestore,
  // persistentLocalCache,
  // persistentMultipleTabManager,
} from 'firebase/firestore';
import { getStorage } from 'firebase/storage';

const firebaseConfig = {
  apiKey: 'REMOVED_API_KEY',
  // Custom domain configuration for production
  authDomain:
    import.meta.env.PROD
      ? 'my.eb.app'
      : 'your-firebase-app.firebaseapp.com',
  projectId: 'your-firebase-app',
  storageBucket: 'your-firebase-app.firebasestorage.app',
  messagingSenderId: '000000000000',
  appId: '1:000000000000:web:your-firebase-app-id',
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

// Initialize Firestore
// Using simple getFirestore for now - you can enable persistent cache later if needed
const db = getFirestore(app, 'my-eb-app-db');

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
