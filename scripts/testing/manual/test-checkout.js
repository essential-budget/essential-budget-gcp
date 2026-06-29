#!/usr/bin/env node

/**
 * Test the subscription checkout endpoint with authentication
 *
 * Usage:
 *   node scripts/test-checkout.js
 *
 * Requires .env.test file with TEST_EMAIL and TEST_PASSWORD
 */

const https = require('https');
const fs = require('fs');
const path = require('path');

// Load .env.test if it exists
const envPath = path.join(__dirname, '..', '.env.test');
if (fs.existsSync(envPath)) {
  const envContent = fs.readFileSync(envPath, 'utf8');
  envContent.split('\n').forEach((line) => {
    // Skip comments and empty lines
    if (line.startsWith('#') || !line.trim()) return;

    const match = line.match(/^([^=]+)=(.*)$/);
    if (match) {
      const key = match[1].trim();
      let value = match[2].trim();

      // Remove surrounding quotes if present
      if (
        (value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))
      ) {
        value = value.slice(1, -1);
      }

      if (!process.env[key]) {
        process.env[key] = value;
      }
    }
  });
}

const FIREBASE_API_KEY =
  process.env.VITE_FIREBASE_API_KEY ||
  'REMOVED_API_KEY';

async function getFirebaseToken(email, password) {
  const data = JSON.stringify({
    email,
    password,
    returnSecureToken: true,
  });

  const options = {
    hostname: 'identitytoolkit.googleapis.com',
    path: `/v1/accounts:signInWithPassword?key=${FIREBASE_API_KEY}`,
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Content-Length': data.length,
    },
  };

  return new Promise((resolve, reject) => {
    const req = https.request(options, (res) => {
      let responseData = '';

      res.on('data', (chunk) => {
        responseData += chunk;
      });

      res.on('end', () => {
        try {
          const parsed = JSON.parse(responseData);
          if (parsed.error) {
            reject(new Error(parsed.error.message));
          } else {
            resolve(parsed);
          }
        } catch (error) {
          reject(error);
        }
      });
    });

    req.on('error', reject);
    req.write(data);
    req.end();
  });
}

async function testCheckout(token) {
  const data = JSON.stringify({
    priceId: 'price_1234567890', // Replace with actual price ID if needed
    successUrl: 'https://my.eb.app/success',
    cancelUrl: 'https://my.eb.app/cancel',
  });

  const options = {
    hostname: 'your-backend.a.run.app',
    path: '/api/subscription/checkout',
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'Content-Length': data.length,
    },
  };

  return new Promise((resolve, reject) => {
    const req = https.request(options, (res) => {
      let responseData = '';

      res.on('data', (chunk) => {
        responseData += chunk;
      });

      res.on('end', () => {
        try {
          const parsed = JSON.parse(responseData);
          resolve({ status: res.statusCode, data: parsed });
        } catch (error) {
          resolve({ status: res.statusCode, data: responseData });
        }
      });
    });

    req.on('error', reject);
    req.write(data);
    req.end();
  });
}

async function main() {
  const email = process.env.TEST_EMAIL;
  const password = process.env.TEST_PASSWORD;

  if (!email || !password) {
    console.error(
      'Error: TEST_EMAIL and TEST_PASSWORD must be set in .env.test',
    );
    process.exit(1);
  }

  try {
    console.log('Getting Firebase token for:', email);
    const authResult = await getFirebaseToken(email, password);
    console.log('✓ Token obtained successfully\n');

    console.log('Testing checkout endpoint...');
    const result = await testCheckout(authResult.idToken);

    console.log('\nResponse Status:', result.status);
    console.log('Response Body:', JSON.stringify(result.data, null, 2));

    if (result.status === 429) {
      console.log('\n⚠️  Rate limit hit! This is expected behavior.');
      console.log('Checkout endpoint allows 10 requests per day.');
    } else if (result.status === 200) {
      console.log('\n✓ Checkout endpoint working correctly!');
      if (result.data.sessionUrl) {
        console.log('Stripe session URL:', result.data.sessionUrl);
      }
    } else if (result.status === 401) {
      console.log('\n❌ Authentication failed. Check your credentials.');
    } else {
      console.log('\n⚠️  Unexpected response. Check the details above.');
    }
  } catch (error) {
    console.error('\n❌ Error:', error.message);
    process.exit(1);
  }
}

main();
