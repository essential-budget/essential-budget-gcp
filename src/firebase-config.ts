import { initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider /* connectAuthEmulator */,
} from 'firebase/auth';
import {
  getFirestore,
  // connectFirestoreEmulator,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
} from 'firebase/firestore';

const firebaseConfig = {
  apiKey: 'REMOVED_API_KEY',
  // TODO: If you're hosting your app with Firebase Hosting using a custom domain,
  // you can configure the Firebase SDK to use your custom domain as the authDomain.
  // See: https://firebase.google.com/docs/auth/web/redirect-best-practices?hl=en&authuser=0#update-authdomain
  // If using a custom domain, replace authDomain with your hosting domain:
  // authDomain: 'your-custom-domain.com',
  authDomain:
    process.env.NODE_ENV === 'production'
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
const provider = new GoogleAuthProvider();

// Configure Google Auth Provider
provider.setCustomParameters({
  prompt: 'select_account',
});

// Initialize Firestore after Auth with local cache
// to reduce reads and support partial offline data
// const db = initializeFirestore(app, {
//   localCache: persistentLocalCache({
//     tabManager: persistentMultipleTabManager(),
//   }),
// });

const db = getFirestore(app, 'my-eb-app-db');

// Connect to emulators in development
// if (import.meta.env.DEV) {
//   connectFirestoreEmulator(db, 'localhost', 8080);
//   connectAuthEmulator(auth, 'http://localhost:9099', { disableWarnings: true });
// }

export { auth, provider, db };
