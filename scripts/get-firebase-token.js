#!/usr/bin/env node

/**
 * Get a Firebase ID token for testing API endpoints
 *
 * Usage:
 *   node scripts/get-firebase-token.js <email> <password>
 *
 * Or set environment variables in .env.test:
 *   TEST_EMAIL=your-test@email.com
 *   TEST_PASSWORD=your-test-password
 *   node scripts/get-firebase-token.js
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

async function main() {
  const email = process.argv[2] || process.env.TEST_EMAIL;
  const password = process.argv[3] || process.env.TEST_PASSWORD;

  if (!email || !password) {
    console.error(
      'Usage: node scripts/get-firebase-token.js <email> <password>',
    );
    console.error('Or set TEST_EMAIL and TEST_PASSWORD environment variables');
    process.exit(1);
  }

  try {
    console.error('Getting Firebase token for:', email);
    const result = await getFirebaseToken(email, password);

    // Output only the token to stdout for easy piping
    console.log(result.idToken);

    // Output additional info to stderr so it doesn't interfere with piping
    console.error('\nToken obtained successfully!');
    console.error('Expires in:', result.expiresIn, 'seconds');
    console.error('\nTo test the auth endpoint:');
    console.error(
      `curl -s -H "Authorization: Bearer ${result.idToken.substring(0, 20)}..." https://api.eb.app/api/auth-verify-9m2p4v | python3 -m json.tool`,
    );
    console.error('\nTo test the checkout endpoint (POST):');
    console.error(
      `curl -X POST -H "Authorization: Bearer ${result.idToken.substring(0, 20)}..." -H "Content-Type: application/json" -d '{"priceId":"price_123","successUrl":"https://my.eb.app/success","cancelUrl":"https://my.eb.app/cancel"}' https://api.eb.app/api/subscription/checkout`,
    );
  } catch (error) {
    console.error('Error:', error.message);
    process.exit(1);
  }
}

main();
