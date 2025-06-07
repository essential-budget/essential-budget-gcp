/*
USAGE

Go to Firebase app > Project Settings > Service accounts > "Generate new private key"
Save file

Set keyFile to file path to your saved file

run:
node ./scripts/admin-setup-scripts/enable-totp.js

Should output:
✅ TOTP MFA enabled successfully!
Project config updated: {
  "state": "DISABLED",      // ← MFA ENFORCEMENT is disabled (optional)
  "factorIds": [],
  "providerConfigs": [
    {
      "totpProviderConfig": {
        "adjacentIntervals": 5
      },
      "state": "ENABLED"   // ← TOTP PROVIDER is enabled (available)
    }
  ]
}
**/

import { initializeApp, cert } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { readFileSync } from 'fs';

const keyFile =
  '/Users/j/reef/firebase-client-secrets/my-eb-app/your-firebase-app-adminsdk.json';

// Load your service account key
// Read from file (recommended for one-time setup)
const serviceAccount = JSON.parse(readFileSync(keyFile, 'utf8'));

// Initialize Firebase Admin
initializeApp({
  credential: cert(serviceAccount),
});

async function enableTOTPMFA() {
  try {
    const projectConfig = await getAuth()
      .projectConfigManager()
      .updateProjectConfig({
        multiFactorConfig: {
          providerConfigs: [
            {
              state: 'ENABLED',
              totpProviderConfig: {
                adjacentIntervals: 5, // Number of time windows to accept (0-10)
              },
            },
          ],
        },
      });

    console.log('✅ TOTP MFA enabled successfully!');
    console.log(
      'Project config updated:',
      JSON.stringify(projectConfig.multiFactorConfig, null, 2),
    );
  } catch (error) {
    console.error('❌ Error enabling TOTP MFA:', error);
    process.exit(1);
  }
}

// Run the enablement
enableTOTPMFA();
