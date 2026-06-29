// Test backend authentication
const admin = require('firebase-admin');

// Initialize Firebase Admin with your service account
const serviceAccount = require('./firebase-service-account.json');

admin.initializeApp({
  credential: admin.credential.cert(serviceAccount),
});

async function testBackendAuth() {
  try {
    // Create a custom token for testing
    const uid = 'test-user-' + Date.now();
    const customToken = await admin.auth().createCustomToken(uid);

    console.log('Custom token created for testing');
    console.log('UID:', uid);
    console.log('\nTo test the backend, you need to:');
    console.log(
      '1. Exchange this custom token for an ID token using Firebase Auth SDK',
    );
    console.log('2. Use the ID token in the Authorization header');
    console.log('\nCustom Token:', customToken);

    // Note: You can't directly use custom token for API calls
    // It needs to be exchanged for an ID token through Firebase Auth
  } catch (error) {
    console.error('Error:', error);
  } finally {
    process.exit(0);
  }
}

testBackendAuth();
