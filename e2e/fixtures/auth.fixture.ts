/**
 * Authentication Fixture for E2E Tests
 *
 * Firebase SDK v9+ stores auth state in IndexedDB, not localStorage.
 * Playwright's storageState() doesn't persist IndexedDB, so we need to
 * programmatically authenticate users by populating IndexedDB before page load.
 *
 * This fixture provides:
 * - authedPage: A page pre-authenticated as the primary test user
 * - strangerPage: A page pre-authenticated as the stranger user
 * - authenticateAs: Dynamic authentication for any user
 */

import { test as base, Page, BrowserContext, expect } from '@playwright/test';
import { TEST_USER, STRANGER_USER } from './test-users';

const FIREBASE_AUTH_EMULATOR_HOST = 'localhost:9099';
const FIREBASE_API_KEY = 'fake-api-key-for-emulator';

type AuthFixtures = {
  /**
   * Page pre-authenticated as the primary test user.
   * Most tests should use this.
   */
  authedPage: Page;

  /**
   * Page pre-authenticated as the stranger user.
   * Useful for authorization tests.
   */
  strangerPage: Page;

  /**
   * Authenticate as a specific user and return the page.
   * Useful for tests that need custom users.
   */
  authenticateAs: (
    email: string,
    password: string,
    displayName: string
  ) => Promise<{ page: Page; context: BrowserContext }>;

  /**
   * Get both primary and stranger pages for cross-user tests.
   */
  bothUsers: { primaryPage: Page; strangerPage: Page };

  /**
   * A second page authenticated as the SAME primary user in a separate
   * browser context. Use together with authedPage for multi-client tests
   * (SSE delivery, visibility-gated tab buffering, cross-client updates).
   */
  secondClientPage: Page;
};

/**
 * Sign in via Firebase Auth Emulator REST API
 */
async function getFirebaseAuthData(
  email: string,
  password: string
): Promise<{
  idToken: string;
  refreshToken: string;
  localId: string;
  expiresIn: string;
  email: string;
}> {
  const signInUrl = `http://${FIREBASE_AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=fake-api-key`;
  const response = await fetch(signInUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email,
      password,
      returnSecureToken: true,
    }),
  });

  if (!response.ok) {
    const error = await response.text();
    throw new Error(`Failed to sign in ${email}: ${error}`);
  }

  return response.json();
}

/**
 * Create init script that populates Firebase IndexedDB before page loads
 */
function createFirebaseAuthInitScript(
  authData: Awaited<ReturnType<typeof getFirebaseAuthData>>,
  displayName: string
): string {
  const authState = {
    uid: authData.localId,
    email: authData.email,
    emailVerified: true,
    displayName,
    isAnonymous: false,
    providerData: [
      {
        providerId: 'password',
        uid: authData.email,
        displayName,
        email: authData.email,
        phoneNumber: null,
        photoURL: null,
      },
    ],
    stsTokenManager: {
      refreshToken: authData.refreshToken,
      accessToken: authData.idToken,
      expirationTime: Date.now() + parseInt(authData.expiresIn) * 1000,
    },
    createdAt: Date.now().toString(),
    lastLoginAt: Date.now().toString(),
    apiKey: FIREBASE_API_KEY,
    appName: '[DEFAULT]',
  };

  // Return script that populates IndexedDB
  return `
    (function() {
      const authState = ${JSON.stringify(authState)};
      const apiKey = '${FIREBASE_API_KEY}';

      const request = indexedDB.open('firebaseLocalStorageDb', 1);

      request.onupgradeneeded = (event) => {
        const db = event.target.result;
        if (!db.objectStoreNames.contains('firebaseLocalStorage')) {
          db.createObjectStore('firebaseLocalStorage');
        }
      };

      request.onsuccess = (event) => {
        const db = event.target.result;
        const transaction = db.transaction('firebaseLocalStorage', 'readwrite');
        const store = transaction.objectStore('firebaseLocalStorage');

        // Firebase stores auth state with key format: firebase:authUser:{apiKey}:{appName}
        const authKey = 'firebase:authUser:' + apiKey + ':[DEFAULT]';
        store.put({ fbaseKey: authKey, value: authState }, authKey);

        transaction.oncomplete = () => db.close();
      };
    })();
  `;
}

/**
 * Set up authentication for a context
 */
async function setupAuthentication(
  context: BrowserContext,
  email: string,
  password: string,
  displayName: string
): Promise<void> {
  const authData = await getFirebaseAuthData(email, password);
  const initScript = createFirebaseAuthInitScript(authData, displayName);
  await context.addInitScript(initScript);
}

export const test = base.extend<AuthFixtures>({
  /**
   * Pre-authenticated page as primary test user
   */
  authedPage: async ({ page, context }, use) => {
    await setupAuthentication(
      context,
      TEST_USER.EMAIL,
      TEST_USER.PASSWORD,
      TEST_USER.DISPLAY_NAME
    );
    await use(page);
  },

  /**
   * Pre-authenticated stranger page
   */
  strangerPage: async ({ browser }, use) => {
    const context = await browser.newContext();
    await setupAuthentication(
      context,
      STRANGER_USER.EMAIL,
      STRANGER_USER.PASSWORD,
      STRANGER_USER.DISPLAY_NAME
    );
    const page = await context.newPage();
    await use(page);
    await context.close();
  },

  /**
   * Dynamic authentication for any user
   */
  authenticateAs: async ({ browser }, use) => {
    const contexts: BrowserContext[] = [];

    const authenticate = async (
      email: string,
      password: string,
      displayName: string
    ) => {
      const context = await browser.newContext();
      contexts.push(context);
      await setupAuthentication(context, email, password, displayName);
      const page = await context.newPage();
      return { page, context };
    };

    await use(authenticate);

    for (const ctx of contexts) {
      await ctx.close();
    }
  },

  /**
   * Second client as the same primary user (separate context)
   */
  secondClientPage: async ({ browser }, use) => {
    const context = await browser.newContext();
    await setupAuthentication(
      context,
      TEST_USER.EMAIL,
      TEST_USER.PASSWORD,
      TEST_USER.DISPLAY_NAME
    );
    const page = await context.newPage();
    await use(page);
    await context.close();
  },

  /**
   * Both users for cross-user testing
   */
  bothUsers: async ({ browser }, use) => {
    const primaryContext = await browser.newContext();
    await setupAuthentication(
      primaryContext,
      TEST_USER.EMAIL,
      TEST_USER.PASSWORD,
      TEST_USER.DISPLAY_NAME
    );
    const primaryPage = await primaryContext.newPage();

    const strangerContext = await browser.newContext();
    await setupAuthentication(
      strangerContext,
      STRANGER_USER.EMAIL,
      STRANGER_USER.PASSWORD,
      STRANGER_USER.DISPLAY_NAME
    );
    const strangerPage = await strangerContext.newPage();

    await use({ primaryPage, strangerPage });

    await primaryContext.close();
    await strangerContext.close();
  },
});

// Re-export expect
export { expect };

/**
 * Helper to sign out the current user
 */
export async function signOut(page: Page): Promise<void> {
  await page.evaluate(async () => {
    // Clear IndexedDB
    const deleteRequest = indexedDB.deleteDatabase('firebaseLocalStorageDb');
    await new Promise<void>((resolve) => {
      deleteRequest.onsuccess = () => resolve();
      deleteRequest.onerror = () => resolve();
    });
  });
}

/**
 * Re-export test users for convenience
 */
export { TEST_USER, STRANGER_USER };
