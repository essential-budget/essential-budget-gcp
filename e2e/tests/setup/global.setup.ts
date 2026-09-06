/**
 * Global Setup Project for E2E Tests
 *
 * This is a Playwright 1.56+ setup project that runs BEFORE all test projects.
 * It sets up the infrastructure and authenticates test users.
 *
 * What it does:
 * 1. Verifies PostgreSQL is running
 * 2. Starts Docker services (Redis, Nginx) if not running
 * 3. Resets the E2E test database
 * 4. Creates Firebase Auth Emulator users
 * 5. Seeds test data
 * 6. Authenticates both test users and saves storage states
 */

import { test as setup, expect } from '@playwright/test';
import { execSync, spawn } from 'child_process';
import { existsSync, mkdirSync } from 'fs';
import { resolve } from 'path';
import {
  TEST_USER,
  STRANGER_USER,
  BAN_TARGET_USER,
  SHARE_TOGGLE_USER,
  STAFF_USER,
  PRIMARY_AUTH_FILE,
  STRANGER_AUTH_FILE,
  TEST_BUDGET_ID,
} from '../../fixtures/test-users';
import { E2E_DATABASE_URL } from '../../fixtures/test-env';

// Project root is 3 levels up from this file (e2e/tests/setup/global.setup.ts)
const PROJECT_ROOT = resolve(__dirname, '..', '..', '..');
const FIREBASE_AUTH_EMULATOR_HOST =
  process.env.FIREBASE_AUTH_EMULATOR_HOST || 'localhost:9099';
const IS_CI = !!process.env.CI;

/**
 * Wait for a service to be available via HTTP
 */
async function waitForHttp(
  url: string,
  maxAttempts: number = 30,
): Promise<void> {
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const response = await fetch(url);
      if (response.ok || response.status === 404) {
        return;
      }
    } catch {
      // Service not ready yet
    }
    if (attempt === maxAttempts) {
      throw new Error(`Service at ${url} not available after ${maxAttempts}s`);
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
}

/**
 * Check if a port is in use
 */
function isPortInUse(port: number): boolean {
  try {
    execSync(`lsof -Pi :${port} -sTCP:LISTEN -t`, { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

/**
 * Pinned firebase-tools version for the npx fallback below. Pinned (not
 * "latest") so a machine without a global `firebase` gets a deterministic
 * emulator version instead of whatever npm publishes that day. Bump
 * intentionally. (firebase-tools is deliberately NOT a repo devDependency: e2e
 * is a local/manual gate, and adding this heavy package would tax every
 * `bun install`, including the unit-test CI jobs that never run e2e.)
 */
const FIREBASE_TOOLS_VERSION = '15.22.4';

/**
 * Resolve the command used to launch the Firebase emulator.
 *
 * `firebase-tools` is not a repo dependency, so a bare `spawn('firebase', ...)`
 * fails with `spawn firebase ENOENT` on any machine without a global install
 * (the exact failure that used to require manually pre-starting the emulator).
 * Prefer a global `firebase` when it is on PATH (fast path; CI deploy jobs and
 * dev machines install it globally), and otherwise fall back to a
 * version-pinned `npx firebase-tools`, which resolves a cached copy or fetches
 * that exact version on first use. The resulting process command line still
 * contains "firebase...emulators", so global.teardown's
 * `pkill -f "firebase.*emulators"` matches it either way.
 */
function resolveFirebaseLauncher(): { command: string; prefixArgs: string[] } {
  try {
    execSync('command -v firebase', { stdio: 'ignore' });
    return { command: 'firebase', prefixArgs: [] };
  } catch {
    return {
      command: 'npx',
      prefixArgs: ['--yes', `firebase-tools@${FIREBASE_TOOLS_VERSION}`],
    };
  }
}

/**
 * Create a user in Firebase Auth Emulator and return the generated UID
 */
async function createFirebaseUser(
  email: string,
  password: string,
  displayName: string,
): Promise<string | null> {
  // Use the signUp endpoint with a fake API key (emulator accepts any key)
  const url = `http://${FIREBASE_AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=fake-api-key`;

  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email,
        password,
        displayName,
        returnSecureToken: true,
      }),
    });

    if (!response.ok) {
      const text = await response.text();
      // If user exists, try to sign in to get the UID
      if (text.includes('EMAIL_EXISTS')) {
        const signInUrl = `http://${FIREBASE_AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=fake-api-key`;
        const signInResponse = await fetch(signInUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email, password, returnSecureToken: true }),
        });
        if (signInResponse.ok) {
          const data = await signInResponse.json();
          console.log(
            `  ✓ Firebase user exists: ${email} (uid: ${data.localId})`,
          );
          return data.localId;
        }
      }
      console.warn(`  Warning creating user ${email}: ${text}`);
      return null;
    }

    const data = await response.json();
    console.log(`  ✓ Created Firebase user: ${email} (uid: ${data.localId})`);
    return data.localId;
  } catch (error) {
    console.warn(`  Warning creating Firebase user ${email}:`, error);
    return null;
  }
}

setup.describe.configure({ mode: 'serial' });

// Increase timeout for setup since it does infrastructure work
setup.setTimeout(120000); // 2 minutes

setup('setup infrastructure', async () => {
  console.log('');
  console.log('='.repeat(60));
  console.log('  E2E Test Suite Setup (Multi-Instance Mode)');
  console.log('='.repeat(60));
  console.log('');

  // 1. Check if PostgreSQL is running
  console.log('[1/6] Checking PostgreSQL...');
  try {
    if (IS_CI) {
      // In CI, PostgreSQL is available via service container
      execSync('pg_isready -h localhost -q', { stdio: 'ignore' });
    } else {
      // Local: Use pg_isready from PATH (Homebrew)
      execSync('pg_isready -q', { stdio: 'ignore' });
    }
    console.log('  ✓ PostgreSQL is running');
  } catch {
    throw new Error(
      IS_CI
        ? 'PostgreSQL service is not running.'
        : 'PostgreSQL is not running. Please start it: brew services start postgresql@17',
    );
  }

  // 2. Check Redis
  console.log('[2/6] Checking Redis...');
  if (IS_CI) {
    // In CI, Redis is available via service container - just verify it's reachable
    try {
      execSync('redis-cli -h localhost ping', { stdio: 'ignore' });
      console.log('  ✓ Redis service is running');
    } catch {
      // Redis CLI might not be installed, but the service should still work
      console.log('  ✓ Redis service assumed running (CI)');
    }
  } else {
    // Local: Use Docker Compose
    // Container name is 'my-eb-app-redis' (set in docker-compose.yml)
    let redisRunning = false;
    try {
      execSync('docker exec my-eb-app-redis redis-cli ping', {
        stdio: 'ignore',
      });
      redisRunning = true;
      console.log('  ✓ Redis already running');
    } catch {
      // Redis not running, need to start it
    }

    if (!redisRunning) {
      console.log('  Starting Redis via Docker Compose...');
      try {
        execSync('docker-compose up -d redis', {
          cwd: PROJECT_ROOT,
          stdio: 'inherit',
        });
        // Wait for Redis to be ready (check every 500ms, up to 30 seconds)
        let attempts = 0;
        const maxAttempts = 60;
        while (attempts < maxAttempts) {
          try {
            execSync('docker exec my-eb-app-redis redis-cli ping', {
              stdio: 'ignore',
            });
            break;
          } catch {
            attempts++;
            await new Promise((r) => setTimeout(r, 500));
          }
        }
        if (attempts >= maxAttempts) {
          throw new Error('Redis failed to start within 30 seconds');
        }
        console.log('  ✓ Redis started');
      } catch (error) {
        throw new Error(
          `Failed to start Redis. Ensure Docker is running and try: docker-compose up -d redis\n${error}`,
        );
      }
    }
  }

  // 3. Reset E2E database
  // In CI: Reset here in the setup test
  // Locally: Already reset before Playwright started (in test:e2e script)
  //          This ensures the backend connects to a properly configured database
  if (IS_CI) {
    console.log('[3/6] Resetting E2E database...');
    execSync('./scripts/database/e2e/reset-e2e-db.sh', {
      cwd: PROJECT_ROOT,
      stdio: 'inherit',
    });
  } else {
    console.log('[3/6] E2E database (already reset by test:e2e script)');
  }

  // 4. Start Firebase Auth Emulator if not running
  // NOTE: Use 'your-firebase-app' to match backend firebase-admin.ts config
  console.log('[4/6] Checking Firebase Auth Emulator...');
  const emulatorPort =
    parseInt(FIREBASE_AUTH_EMULATOR_HOST.split(':')[1]) || 9099;
  if (isPortInUse(emulatorPort)) {
    console.log('  ✓ Firebase Auth Emulator already running');
  } else {
    const { command, prefixArgs } = resolveFirebaseLauncher();
    console.log(
      `  Starting Firebase Auth Emulator (via ${command === 'npx' ? 'npx firebase-tools' : 'firebase'})...`,
    );
    // Start in background with 'your-firebase-app' to match backend
    const emulator = spawn(
      command,
      [
        ...prefixArgs,
        'emulators:start',
        '--only',
        'auth',
        '--project',
        'your-firebase-app',
      ],
      {
        cwd: PROJECT_ROOT,
        detached: true,
        stdio: 'ignore',
      },
    );
    emulator.unref();

    // Wait for emulator to be ready. Allow extra time for the npx fallback,
    // whose first run may fetch firebase-tools before the emulator binds.
    await waitForHttp(`http://${FIREBASE_AUTH_EMULATOR_HOST}`, 60);
    console.log('  ✓ Firebase Auth Emulator started');
  }

  // Create Firebase users in emulator and get their UIDs
  console.log('  Creating Firebase users...');
  const testUserFirebaseUid = await createFirebaseUser(
    TEST_USER.EMAIL,
    TEST_USER.PASSWORD,
    TEST_USER.DISPLAY_NAME,
  );
  const strangerUserFirebaseUid = await createFirebaseUser(
    STRANGER_USER.EMAIL,
    STRANGER_USER.PASSWORD,
    STRANGER_USER.DISPLAY_NAME,
  );
  const banTargetFirebaseUid = await createFirebaseUser(
    BAN_TARGET_USER.EMAIL,
    BAN_TARGET_USER.PASSWORD,
    BAN_TARGET_USER.DISPLAY_NAME,
  );
  const shareToggleFirebaseUid = await createFirebaseUser(
    SHARE_TOGGLE_USER.EMAIL,
    SHARE_TOGGLE_USER.PASSWORD,
    SHARE_TOGGLE_USER.DISPLAY_NAME,
  );
  const staffFirebaseUid = await createFirebaseUser(
    STAFF_USER.EMAIL,
    STAFF_USER.PASSWORD,
    STAFF_USER.DISPLAY_NAME,
  );

  if (
    !testUserFirebaseUid ||
    !strangerUserFirebaseUid ||
    !banTargetFirebaseUid ||
    !shareToggleFirebaseUid ||
    !staffFirebaseUid
  ) {
    throw new Error('Failed to create Firebase users');
  }
  console.log('  ✓ Firebase users created');

  // 5. Seed test data with Firebase UIDs from emulator
  console.log('[5/6] Seeding test data...');
  execSync(
    `DATABASE_URL=${E2E_DATABASE_URL} E2E_TEST_USER_FIREBASE_UID=${testUserFirebaseUid} E2E_STRANGER_USER_FIREBASE_UID=${strangerUserFirebaseUid} E2E_BAN_TARGET_FIREBASE_UID=${banTargetFirebaseUid} E2E_SHARE_TOGGLE_FIREBASE_UID=${shareToggleFirebaseUid} E2E_STAFF_FIREBASE_UID=${staffFirebaseUid} bun run scripts/database/e2e/seed-e2e-data.ts`,
    {
      cwd: PROJECT_ROOT,
      stdio: 'inherit',
    },
  );

  // 6. Ensure storage directory exists
  console.log('[6/6] Preparing auth storage...');
  const storageDir = resolve(PROJECT_ROOT, 'e2e', 'storage');
  if (!existsSync(storageDir)) {
    mkdirSync(storageDir, { recursive: true });
  }
  console.log('  ✓ Storage directory ready');

  console.log('');
  console.log('='.repeat(60));
  console.log('  Infrastructure setup complete!');
  console.log('='.repeat(60));
  console.log('');
});

setup('authenticate primary user', async ({ page, context }) => {
  console.log('Authenticating primary test user...');

  // Sign in via Firebase Auth Emulator REST API
  const signInUrl = `http://${FIREBASE_AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=fake-api-key`;
  const signInResponse = await fetch(signInUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: TEST_USER.EMAIL,
      password: TEST_USER.PASSWORD,
      returnSecureToken: true,
    }),
  });

  if (!signInResponse.ok) {
    const error = await signInResponse.text();
    throw new Error(`Failed to sign in primary user: ${error}`);
  }

  const authData = await signInResponse.json();
  console.log(`  ✓ Got auth token for ${TEST_USER.EMAIL}`);

  // Create the Firebase auth state object
  const authState = {
    uid: authData.localId,
    email: authData.email,
    emailVerified: true,
    displayName: TEST_USER.DISPLAY_NAME,
    isAnonymous: false,
    providerData: [],
    stsTokenManager: {
      refreshToken: authData.refreshToken,
      accessToken: authData.idToken,
      expirationTime: Date.now() + parseInt(authData.expiresIn) * 1000,
    },
    createdAt: Date.now().toString(),
    lastLoginAt: Date.now().toString(),
    apiKey: 'fake-api-key-for-emulator',
    appName: '[DEFAULT]',
  };

  // Use addInitScript to populate IndexedDB BEFORE the page loads
  // Firebase SDK v9+ uses IndexedDB for auth persistence, not localStorage
  await context.addInitScript((authStateStr) => {
    const authState = JSON.parse(authStateStr);
    const apiKey = 'fake-api-key-for-emulator';

    const request = indexedDB.open('firebaseLocalStorageDb', 1);

    request.onupgradeneeded = (event) => {
      const db = (event.target as IDBOpenDBRequest).result;
      if (!db.objectStoreNames.contains('firebaseLocalStorage')) {
        db.createObjectStore('firebaseLocalStorage');
      }
    };

    request.onsuccess = (event) => {
      const db = (event.target as IDBOpenDBRequest).result;
      const transaction = db.transaction('firebaseLocalStorage', 'readwrite');
      const store = transaction.objectStore('firebaseLocalStorage');

      // Firebase stores auth state with key format: firebase:authUser:{apiKey}:{appName}
      const authKey = 'firebase:authUser:' + apiKey + ':[DEFAULT]';
      store.put({ fbaseKey: authKey, value: authState }, authKey);

      transaction.oncomplete = () => db.close();
    };
  }, JSON.stringify(authState));

  // Navigate to app
  await page.goto('/');

  // Wait for the Ionic app shell to be visible (indicates React has rendered)
  await expect(page.locator('ion-app')).toBeVisible({ timeout: 30000 });

  // Brief wait for IndexedDB operations to complete and Firebase to pick up auth
  await page.waitForTimeout(1000);

  // Wait for the app to recognize the auth and redirect to budgets
  // The app has landed on '/' (Dashboard) post-auth since the dashboard
  // rework; accept either it or the legacy budgets route. (Stale-expectation
  // fix: local fresh-boot e2e was broken by the /internal/health removal,
  // so this drift went unnoticed.)
  await page.waitForURL(
    (url) => url.pathname === '/' || url.pathname.includes('/tracker/budgets'),
    { timeout: 30000 },
  );

  // Wait for budgets page to load (but don't fail if test budget isn't visible)
  // The actual test authentication is handled by auth.fixture.ts
  // This step just verifies the infrastructure is working
  await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {
    // networkidle can be flaky with SSE connections, continue anyway
  });

  // Try to verify test budget, but allow continuation if it fails
  // Infrastructure verification is the priority here (docs runs rename the
  // budget to Family Budget in the docs fixture seed).
  const expectedBudgetName =
    process.env.DOCS_SCREENSHOTS === '1' ? 'Family Budget' : 'Test Budget';
  try {
    await expect(page.getByText(expectedBudgetName)).toBeVisible({
      timeout: 5000,
    });
    console.log('  ✓ Test budget visible - infrastructure fully verified');
  } catch {
    console.log(
      '  ⚠ Test budget not immediately visible - this may be a timing issue',
    );
    console.log('    Tests will retry authentication via auth.fixture.ts');
  }

  // Save authentication state
  await page.context().storageState({ path: PRIMARY_AUTH_FILE });

  console.log(`  ✓ Primary user authenticated (${TEST_USER.EMAIL})`);
  console.log(`  ✓ Storage state saved to ${PRIMARY_AUTH_FILE}`);
});

setup('authenticate stranger user', async ({ page, context }) => {
  console.log('Authenticating stranger test user...');

  // Sign in via Firebase Auth Emulator REST API
  const signInUrl = `http://${FIREBASE_AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=fake-api-key`;
  const signInResponse = await fetch(signInUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: STRANGER_USER.EMAIL,
      password: STRANGER_USER.PASSWORD,
      returnSecureToken: true,
    }),
  });

  if (!signInResponse.ok) {
    const error = await signInResponse.text();
    throw new Error(`Failed to sign in stranger user: ${error}`);
  }

  const authData = await signInResponse.json();
  console.log(`  ✓ Got auth token for ${STRANGER_USER.EMAIL}`);

  // Create the Firebase auth state object
  const authState = {
    uid: authData.localId,
    email: authData.email,
    emailVerified: true,
    displayName: STRANGER_USER.DISPLAY_NAME,
    isAnonymous: false,
    providerData: [],
    stsTokenManager: {
      refreshToken: authData.refreshToken,
      accessToken: authData.idToken,
      expirationTime: Date.now() + parseInt(authData.expiresIn) * 1000,
    },
    createdAt: Date.now().toString(),
    lastLoginAt: Date.now().toString(),
    apiKey: 'fake-api-key-for-emulator',
    appName: '[DEFAULT]',
  };

  // Use addInitScript to populate IndexedDB BEFORE the page loads
  // Firebase SDK v9+ uses IndexedDB for auth persistence, not localStorage
  await context.addInitScript((authStateStr) => {
    const authState = JSON.parse(authStateStr);
    const apiKey = 'fake-api-key-for-emulator';

    const request = indexedDB.open('firebaseLocalStorageDb', 1);

    request.onupgradeneeded = (event) => {
      const db = (event.target as IDBOpenDBRequest).result;
      if (!db.objectStoreNames.contains('firebaseLocalStorage')) {
        db.createObjectStore('firebaseLocalStorage');
      }
    };

    request.onsuccess = (event) => {
      const db = (event.target as IDBOpenDBRequest).result;
      const transaction = db.transaction('firebaseLocalStorage', 'readwrite');
      const store = transaction.objectStore('firebaseLocalStorage');

      // Firebase stores auth state with key format: firebase:authUser:{apiKey}:{appName}
      const authKey = 'firebase:authUser:' + apiKey + ':[DEFAULT]';
      store.put({ fbaseKey: authKey, value: authState }, authKey);

      transaction.oncomplete = () => db.close();
    };
  }, JSON.stringify(authState));

  // Navigate to app
  await page.goto('/');

  // Wait for the Ionic app shell to be visible (indicates React has rendered)
  await expect(page.locator('ion-app')).toBeVisible({ timeout: 30000 });

  // Brief wait for IndexedDB operations to complete and Firebase to pick up auth
  await page.waitForTimeout(1000);

  // Wait for the app to recognize the auth and redirect to budgets
  // The app has landed on '/' (Dashboard) post-auth since the dashboard
  // rework; accept either it or the legacy budgets route. (Stale-expectation
  // fix: local fresh-boot e2e was broken by the /internal/health removal,
  // so this drift went unnoticed.)
  await page.waitForURL(
    (url) => url.pathname === '/' || url.pathname.includes('/tracker/budgets'),
    { timeout: 30000 },
  );

  // Wait for budgets page to load (but don't fail if budget isn't visible)
  await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {
    // networkidle can be flaky with SSE connections, continue anyway
  });

  // Try to verify stranger budget, but allow continuation if it fails
  try {
    await expect(page.getByText('Stranger Budget')).toBeVisible({
      timeout: 5000,
    });
    console.log('  ✓ Stranger budget visible - infrastructure fully verified');
  } catch {
    console.log(
      '  ⚠ Stranger budget not immediately visible - this may be a timing issue',
    );
    console.log('    Tests will retry authentication via auth.fixture.ts');
  }

  // Save stranger's authentication state
  await page.context().storageState({ path: STRANGER_AUTH_FILE });

  console.log(`  ✓ Stranger user authenticated (${STRANGER_USER.EMAIL})`);
  console.log(`  ✓ Storage state saved to ${STRANGER_AUTH_FILE}`);
});
