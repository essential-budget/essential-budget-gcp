import { initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider /* connectAuthEmulator */,
} from 'firebase/auth';
import {
  // connectFirestoreEmulator,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
} from 'firebase/firestore';

// Firebase configuration for eb-test
// DO NOT COMMIT PRODUCTION CONFIG
const firebaseConfig = {
  apiKey: 'REMOVED_API_KEY',
  // TODO: If you're hosting your app with Firebase Hosting using a custom domain,
  // you can configure the Firebase SDK to use your custom domain as the authDomain.
  // See: https://firebase.google.com/docs/auth/web/redirect-best-practices?hl=en&authuser=0#update-authdomain
  // If using a custom domain, replace authDomain with your hosting domain:
  // authDomain: 'your-custom-domain.com',
  authDomain: 'your-firebase-app-test.firebaseapp.com',
  projectId: 'your-firebase-app-test',
  storageBucket: 'your-firebase-app-test.firebasestorage.app',
  messagingSenderId: '000000000000',
  appId: '1:000000000000:web:your-firebase-app-id',
  measurementId: 'G-H9TCDYGEKN',
};

// Initialize Firebase and Auth first
const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const provider = new GoogleAuthProvider();

// Configure Google Auth Provider
provider.setCustomParameters({
  prompt: 'select_account',
});

// Initialize Firestore after Auth with local cache
// to reduce reads and support partial offline data
const db = initializeFirestore(app, {
  localCache: persistentLocalCache({
    tabManager: persistentMultipleTabManager(),
  }),
});

// Connect to emulators in development
// if (import.meta.env.DEV) {
//   connectFirestoreEmulator(db, 'localhost', 8080);
//   connectAuthEmulator(auth, 'http://localhost:9099', { disableWarnings: true });
// }

export { auth, provider, db };
