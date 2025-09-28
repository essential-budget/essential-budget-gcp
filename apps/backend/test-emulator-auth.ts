#!/usr/bin/env bun
/* global fetch */

/**
 * Test script to create users and get tokens from Firebase Emulator
 */

// Emulator configuration
const AUTH_EMULATOR_HOST = 'localhost:9099';
// const PROJECT_ID = 'test-project'; // Not currently used

interface FirebaseAuthResponse {
  email: string;
  localId: string;
  idToken: string;
}

// Create a test user in the emulator
async function createTestUser(email: string, password: string): Promise<FirebaseAuthResponse> {
  const url = `http://${AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=fake-api-key`;

  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email,
      password,
      returnSecureToken: true
    })
  });

  if (!response.ok) {
    throw new Error(`Failed to create user: ${response.statusText}`);
  }

  const data = await response.json() as FirebaseAuthResponse;
  return data;
}

// Sign in and get ID token
async function signIn(email: string, password: string): Promise<FirebaseAuthResponse> {
  const url = `http://${AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=fake-api-key`;

  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email,
      password,
      returnSecureToken: true
    })
  });

  if (!response.ok) {
    throw new Error(`Failed to sign in: ${response.statusText}`);
  }

  const data = await response.json() as FirebaseAuthResponse;
  return data;
}

// Main test
async function main() {
  try {
    console.log('🔵 Creating test users in Firebase Emulator...\n');

    // Create test user 1
    const user1Created = await createTestUser('test1@example.com', 'password123');
    console.log('✅ Created user 1:', user1Created.email);
    console.log('   UID:', user1Created.localId);
    console.log('   ID Token (truncated):', user1Created.idToken.substring(0, 50) + '...\n');

    // Create test user 2
    const user2Created = await createTestUser('test2@example.com', 'password456');
    console.log('✅ Created user 2:', user2Created.email);
    console.log('   UID:', user2Created.localId);
    console.log('   ID Token (truncated):', user2Created.idToken.substring(0, 50) + '...\n');

    // Sign in to get fresh tokens
    console.log('🔵 Signing in to get fresh ID tokens...\n');

    const user1 = await signIn('test1@example.com', 'password123');
    console.log('✅ User 1 signed in');
    console.log('   Email:', user1.email);
    console.log('   ID Token:', user1.idToken);
    console.log('');

    const user2 = await signIn('test2@example.com', 'password456');
    console.log('✅ User 2 signed in');
    console.log('   Email:', user2.email);
    console.log('   ID Token:', user2.idToken);
    console.log('');

    console.log('🎉 Success! We have ID tokens for both test users.');
    console.log('\n📝 Next step: Use these tokens to test the backend API');

    // Return the tokens for use
    return {
      user1: {
        email: user1.email,
        uid: user1.localId,
        idToken: user1.idToken
      },
      user2: {
        email: user2.email,
        uid: user2.localId,
        idToken: user2.idToken
      }
    };

  } catch (error) {
    console.error('❌ Error:', (error as Error).message);
    process.exit(1);
  }
}

// Run the test
main().then(tokens => {
  console.log('\n📋 Token Summary:');
  console.log('User 1 Token:', tokens.user1.idToken);
  console.log('User 2 Token:', tokens.user2.idToken);
});

export { createTestUser, signIn };