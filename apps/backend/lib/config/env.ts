/**
 * Environment configuration for Cloud Run deployment
 * This configuration handles both local development and Cloud Run production environments
 */

interface EnvConfig {
  port: string;
  nodeEnv: 'development' | 'test' | 'production';
  firebase: {
    projectId: string;
    storageBucket?: string;
  };
  stripe: {
    secretKey?: string;
    webhookSecret?: string;
  };
  ai: {
    geminiApiKey?: string;
  };
  cloudVision: {
    enabled: boolean;
  };
  frontend: {
    url: string;
  };
  cloudRun: {
    serviceUrl?: string;
    region?: string;
  };
}

/**
 * Get environment configuration
 * In Cloud Run, Firebase Admin SDK auto-configures when running in GCP
 * Secrets are loaded from Secret Manager via environment variables
 */
export const config: EnvConfig = {
  // Cloud Run provides PORT env variable, default to 8080
  port: process.env.PORT || '8080',

  // Node environment
  nodeEnv: (process.env.NODE_ENV || 'development') as EnvConfig['nodeEnv'],

  // Firebase configuration
  firebase: {
    projectId: process.env.FIREBASE_PROJECT_ID || 'your-firebase-app',
    storageBucket: process.env.FIREBASE_STORAGE_BUCKET || 'your-firebase-app.appspot.com',
  },

  // Stripe configuration (from Secret Manager in production)
  stripe: {
    secretKey: process.env.STRIPE_SECRET_KEY,
    webhookSecret: process.env.STRIPE_WEBHOOK_SECRET,
  },

  // AI configuration (from Secret Manager in production)
  ai: {
    geminiApiKey: process.env.GEMINI_API_KEY,
  },

  // Cloud Vision API
  cloudVision: {
    enabled: process.env.ENABLE_CLOUD_VISION === 'true',
  },

  // Frontend URL for CORS configuration
  frontend: {
    url: process.env.FRONTEND_URL || (
      process.env.NODE_ENV === 'production'
        ? 'https://your-firebase-app.web.app'
        : 'http://localhost:4000'
    ),
  },

  // Cloud Run specific configuration
  cloudRun: {
    serviceUrl: process.env.CLOUD_RUN_SERVICE_URL,
    region: process.env.CLOUD_RUN_REGION || 'us-central1',
  },
};

/**
 * Validate required environment variables
 * Throws error if critical variables are missing in production
 */
export function validateEnvironment(): void {
  const errors: string[] = [];

  if (config.nodeEnv === 'production') {
    if (!config.stripe.secretKey) {
      errors.push('STRIPE_SECRET_KEY is required in production');
    }
    if (!config.stripe.webhookSecret) {
      errors.push('STRIPE_WEBHOOK_SECRET is required in production');
    }
    if (!config.ai.geminiApiKey) {
      errors.push('GEMINI_API_KEY is required in production');
    }
  }

  if (errors.length > 0) {
    throw new Error(`Environment validation failed:\n${errors.join('\n')}`);
  }
}

/**
 * Check if running in Cloud Run environment
 */
export function isCloudRun(): boolean {
  return process.env.K_SERVICE !== undefined;
}

/**
 * Get the service account for Firebase Admin SDK
 * In Cloud Run, this is handled automatically via Application Default Credentials
 */
export function getFirebaseServiceAccount() {
  // In Cloud Run, return null to use Application Default Credentials
  if (isCloudRun()) {
    return undefined;
  }

  // In local development, use service account file if provided
  if (process.env.GOOGLE_APPLICATION_CREDENTIALS) {
    return process.env.GOOGLE_APPLICATION_CREDENTIALS;
  }

  return undefined;
}

export default config;