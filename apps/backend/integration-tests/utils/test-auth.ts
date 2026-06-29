/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Test Authentication Utilities
 *
 * Provides utilities for creating and managing test users with real Firebase auth tokens
 * for comprehensive integration testing.
 */

import admin from 'firebase-admin';
import { v4 as uuidv4 } from 'uuid';

// Check if we should use emulator
const USE_EMULATOR =
  process.env.FIREBASE_AUTH_EMULATOR_HOST ||
  process.env.USE_FIREBASE_EMULATOR === 'true';

// Initialize Firebase Admin if not already initialized
if (!admin.apps.length) {
  if (USE_EMULATOR) {
    // For emulator, we don't need real credentials
    process.env.FIREBASE_AUTH_EMULATOR_HOST = 'localhost:9099';

    admin.initializeApp({
      projectId: 'your-firebase-app', // Must match emulator project ID
    });

    // Using Firebase Auth Emulator
  } else {
    // Fall back to real Firebase if no emulator
    const serviceAccountKey = process.env.FIREBASE_SERVICE_ACCOUNT_KEY;
    if (!serviceAccountKey) {
      // For emulator mode, we don't need service account
      // No service account key found, using emulator mode
      process.env.FIREBASE_AUTH_EMULATOR_HOST = 'localhost:9099';

      admin.initializeApp({
        projectId: 'your-firebase-app', // Must match emulator project ID
      });
    } else {
      admin.initializeApp({
        credential: admin.credential.cert(JSON.parse(serviceAccountKey)),
        projectId: process.env.FIREBASE_PROJECT_ID,
      });
      // Using real Firebase Auth (not emulator)
    }
  }
}

export interface TestUser {
  uid: string;
  email: string;
  displayName: string;
  token: string;
  customClaims?: Record<string, any>;
}

/**
 * Create a test user with a custom token
 */
export async function createTestUser(
  options: {
    email?: string;
    displayName?: string;
    customClaims?: Record<string, any>;
  } = {},
): Promise<TestUser> {
  let uid = `test-${uuidv4()}`;
  const email = options.email || `test-${uid}@example.com`;
  const displayName = options.displayName || `Test User ${uid.slice(0, 8)}`;

  try {
    // Create or update the user in Firebase Auth
    try {
      await admin.auth().createUser({
        uid,
        email,
        displayName,
        emailVerified: true,
        disabled: false,
      });
    } catch (error: any) {
      // If user already exists with this email, get the existing user
      if (error.code === 'auth/email-already-exists') {
        const existingUser = await admin.auth().getUserByEmail(email);
        uid = existingUser.uid;

        // Update the existing user with new display name if needed
        await admin.auth().updateUser(uid, {
          displayName,
          emailVerified: true,
          disabled: false,
        });
      } else if (error.code === 'auth/uid-already-exists') {
        // If UID exists, update the user
        await admin.auth().updateUser(uid, {
          email,
          displayName,
          emailVerified: true,
          disabled: false,
        });
      } else {
        throw error;
      }
    }

    // Set custom claims if provided
    if (options.customClaims) {
      await admin.auth().setCustomUserClaims(uid, options.customClaims);
    }

    // Create a custom token for testing
    const customToken = await admin
      .auth()
      .createCustomToken(uid, options.customClaims);

    // Exchange custom token for ID token
    const idToken = await getIdToken(customToken);

    return {
      uid,
      email,
      displayName,
      token: idToken, // Return ID token instead of custom token
      customClaims: options.customClaims,
    };
  } catch (error) {
    console.error('Error creating test user:', error);
    throw error;
  }
}

/**
 * Create multiple test users for testing shared budgets and permissions
 */
export async function createTestUsers(count: number = 3): Promise<TestUser[]> {
  const users: TestUser[] = [];

  for (let i = 0; i < count; i++) {
    const user = await createTestUser({
      email: `user${i + 1}@test.com`,
      displayName: `Test User ${i + 1}`,
      customClaims: {
        testUser: true,
        userIndex: i,
      },
    });
    users.push(user);
  }

  return users;
}

/**
 * Clean up test users after tests
 */
export async function cleanupTestUsers(
  users: (TestUser | undefined | null)[],
): Promise<void> {
  // Filter out undefined/null users that may result from failed beforeAll
  const validUsers = users.filter(
    (user): user is TestUser => user != null && user.uid != null,
  );

  if (validUsers.length === 0) {
    return;
  }

  const deletePromises = validUsers.map((user) =>
    admin
      .auth()
      .deleteUser(user.uid)
      .catch((err) => {
        console.warn(`Failed to delete test user ${user.uid}:`, err.message);
      }),
  );

  await Promise.all(deletePromises);
}

/**
 * Get auth headers for a test user
 */
export function getAuthHeaders(user: TestUser): Record<string, string> {
  return {
    Authorization: `Bearer ${user.token}`,
    'Content-Type': 'application/json',
  };
}

/**
 * Exchange custom token for ID token (simulates client auth flow)
 * Note: This requires hitting the Firebase Auth REST API
 */
export async function getIdToken(customToken: string): Promise<string> {
  // When using emulator, exchange custom token for ID token via emulator endpoint
  if (USE_EMULATOR) {
    const emulatorHost =
      process.env.FIREBASE_AUTH_EMULATOR_HOST || 'localhost:9099';
    const url = `http://${emulatorHost}/identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=fake-api-key`;

    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          token: customToken,
          returnSecureToken: true,
        }),
      });

      if (!response.ok) {
        const errorData = await response.text();
        throw new Error(
          `Failed to exchange token: ${response.statusText} - ${errorData}`,
        );
      }

      const data = (await response.json()) as { idToken: string };
      return data.idToken;
    } catch (error) {
      console.error('Failed to exchange custom token for ID token:', error);
      throw error;
    }
  }

  // For real Firebase
  const apiKey = process.env.FIREBASE_API_KEY;
  if (!apiKey) {
    throw new Error('FIREBASE_API_KEY required when not using emulator');
  }

  try {
    const response = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=${apiKey}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          token: customToken,
          returnSecureToken: true,
        }),
      },
    );

    if (!response.ok) {
      throw new Error(`Failed to exchange token: ${response.statusText}`);
    }

    const data = (await response.json()) as { idToken: string };
    return data.idToken;
  } catch (error) {
    console.error('Failed to exchange custom token for ID token:', error);
    throw error;
  }
}

/**
 * Create a test user with a real ID token
 */
export async function createAuthenticatedTestUser(
  options: {
    email?: string;
    displayName?: string;
    customClaims?: Record<string, any>;
  } = {},
): Promise<TestUser> {
  const user = await createTestUser(options);

  // Try to get a real ID token
  try {
    const idToken = await getIdToken(user.token);
    return { ...user, token: idToken };
  } catch {
    // Fall back to custom token if ID token exchange fails
    return user;
  }
}

/**
 * Simulate different user roles for testing permissions
 */
export async function createTestUsersWithRoles(): Promise<{
  owner: TestUser;
  editor: TestUser;
  viewer: TestUser;
  unauthorized: TestUser;
}> {
  const [owner, editor, viewer, unauthorized] = await Promise.all([
    createTestUser({
      email: 'owner@test.com',
      displayName: 'Budget Owner',
      customClaims: { role: 'owner', testUser: true },
    }),
    createTestUser({
      email: 'editor@test.com',
      displayName: 'Budget Editor',
      customClaims: { role: 'editor', testUser: true },
    }),
    createTestUser({
      email: 'viewer@test.com',
      displayName: 'Budget Viewer',
      customClaims: { role: 'viewer', testUser: true },
    }),
    createTestUser({
      email: 'unauthorized@test.com',
      displayName: 'Unauthorized User',
      customClaims: { role: 'none', testUser: true },
    }),
  ]);

  return { owner, editor, viewer, unauthorized };
}

/**
 * Create a premium test user for testing premium features
 */
export async function createPremiumTestUser(): Promise<TestUser> {
  return createTestUser({
    email: 'premium@test.com',
    displayName: 'Premium User',
    customClaims: {
      subscription: 'premium',
      testUser: true,
    },
  });
}

/**
 * Create a free tier test user
 */
export async function createFreeTestUser(): Promise<TestUser> {
  return createTestUser({
    email: 'free@test.com',
    displayName: 'Free User',
    customClaims: {
      subscription: 'free',
      testUser: true,
    },
  });
}

/**
 * Clear ALL users from the emulator (useful for test cleanup)
 * Only works with emulator!
 */
export async function clearEmulatorUsers(): Promise<void> {
  if (!USE_EMULATOR) {
    console.warn('⚠️  clearEmulatorUsers() called but not using emulator');
    return;
  }

  const emulatorHost =
    process.env.FIREBASE_AUTH_EMULATOR_HOST || 'localhost:9099';
  const projectId = admin.app().options.projectId || 'your-firebase-app';

  try {
    // Call emulator REST API to clear all users
    const response = await fetch(
      `http://${emulatorHost}/emulator/v1/projects/${projectId}/accounts`,
      {
        method: 'DELETE',
      },
    );

    if (!response.ok) {
      console.warn('Failed to clear emulator users:', response.statusText);
    }
  } catch (error) {
    console.error('Error clearing emulator users:', error);
  }
}

export default {
  createTestUser,
  createTestUsers,
  createAuthenticatedTestUser,
  cleanupTestUsers,
  clearEmulatorUsers,
  getAuthHeaders,
  getIdToken,
  createTestUsersWithRoles,
  createPremiumTestUser,
  createFreeTestUser,
  USE_EMULATOR,
};
