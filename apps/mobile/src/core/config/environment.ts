/**
 * Environment configuration for the mobile app
 * This file centralizes all environment-specific settings
 */

interface FirebaseConfig {
  apiKey: string;
  authDomain: string;
  projectId: string;
  storageBucket: string;
  messagingSenderId: string;
  appId: string;
  databaseId?: string; // Optional: defaults to '(default)' if not specified
}

interface Environment {
  production: boolean;
  firebase: FirebaseConfig;
  backendUrl: string;
}

/**
 * Development environment configuration
 */
const development: Environment = {
  production: false,
  firebase: {
    apiKey: 'REMOVED_API_KEY',
    authDomain: 'your-firebase-app.firebaseapp.com',
    projectId: 'your-firebase-app',
    storageBucket: 'your-firebase-app.firebasestorage.app',
    messagingSenderId: '000000000000',
    appId: '1:000000000000:web:your-firebase-app-id',
    databaseId: 'my-eb-app-db', // Specify the named database
  },
  backendUrl: 'http://localhost:3000',
};

/**
 * Production environment configuration
 */
const production: Environment = {
  production: true,
  firebase: {
    apiKey: 'REMOVED_API_KEY',
    authDomain: 'my.eb.app', // Custom domain for production
    projectId: 'your-firebase-app',
    storageBucket: 'your-firebase-app.firebasestorage.app',
    messagingSenderId: '000000000000',
    appId: '1:000000000000:web:your-firebase-app-id',
    databaseId: 'my-eb-app-db', // Specify the named database
  },
  backendUrl: 'https://api.eb.app', // Update this to your production backend URL
};

/**
 * Test environment configuration
 * Copy and modify for your test environment
 */
const test: Environment = {
  production: false,
  firebase: {
    apiKey: 'YOUR_TEST_API_KEY',
    authDomain: 'your-test-project.firebaseapp.com',
    projectId: 'your-test-project',
    storageBucket: 'your-test-project.appspot.com',
    messagingSenderId: 'YOUR_TEST_SENDER_ID',
    appId: 'YOUR_TEST_APP_ID',
    databaseId: 'your-test-database', // Optional: remove if using default database
  },
  backendUrl: 'http://localhost:3000',
};

/**
 * Get the current environment based on build mode
 * You can override this by setting VITE_ENV environment variable
 */
export function getEnvironment(): Environment {
  // Check for environment override
  const envName = import.meta.env.VITE_ENV;

  if (envName === 'test') {
    return test;
  }

  // Default to production/development based on build mode
  return import.meta.env.PROD ? production : development;
}

export const environment = getEnvironment();