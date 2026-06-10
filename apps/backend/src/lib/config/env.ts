/**
 * Environment configuration for Cloud Run deployment
 * This configuration handles both local development and Cloud Run production environments
 */

interface EnvConfig {
  port: string;
  nodeEnv: 'development' | 'test' | 'production';
  firebase: {
    projectId: string;
    databaseId?: string;
    storageBucket?: string;
  };
  paddle: {
    apiKey?: string;
    webhookSecret?: string;
    environment?: 'sandbox' | 'production';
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
    region?: string;
  };
}

/**
 * Get environment configuration
 * NO FALLBACKS - All required environment variables must be explicitly set
 * In Cloud Run, Firebase Admin SDK auto-configures when running in GCP
 * Secrets are loaded from Secret Manager via environment variables
 */

function getRequiredEnv(key: string): string {
  const value = process.env[key];
  if (!value) {
    throw new Error(`${key} environment variable is required but not set`);
  }
  return value;
}

function getOptionalEnv(key: string): string | undefined {
  return process.env[key];
}

export const config: EnvConfig = {
  // PORT is set by Cloud Run in production, required in development
  port:
    process.env.NODE_ENV === 'development'
      ? process.env.PORT || '3000' // Only allow default in dev
      : getRequiredEnv('PORT'), // Required in production

  // Node environment - required
  nodeEnv: getRequiredEnv('NODE_ENV') as EnvConfig['nodeEnv'],

  // Firebase configuration - all required
  firebase: {
    projectId: getRequiredEnv('FIREBASE_PROJECT_ID'),
    databaseId: getOptionalEnv('FIREBASE_DATABASE_ID'), // Optional: defaults to '(default)' if not specified
    storageBucket: getOptionalEnv('FIREBASE_STORAGE_BUCKET'),
  },

  // Paddle configuration (from Secret Manager in production)
  paddle: {
    apiKey: getOptionalEnv('PADDLE_API_KEY'),
    webhookSecret: getOptionalEnv('PADDLE_WEBHOOK_SECRET'),
    environment:
      (getOptionalEnv('PADDLE_ENVIRONMENT') as 'sandbox' | 'production') ||
      'sandbox',
  },

  // AI configuration (from Secret Manager in production)
  ai: {
    geminiApiKey: getOptionalEnv('GEMINI_API_KEY'),
  },

  // Cloud Vision API
  cloudVision: {
    enabled: getOptionalEnv('ENABLE_CLOUD_VISION') === 'true',
  },

  // Frontend URL for CORS configuration - required
  frontend: {
    url: getRequiredEnv('FRONTEND_URL'),
  },

  // Cloud Run specific configuration
  cloudRun: {
    region: getOptionalEnv('CLOUD_RUN_REGION') || 'us-central1',
  },
};

/**
 * Validate required environment variables
 * Throws error if critical variables are missing in production
 */
export function validateEnvironment(): void {
  const errors: string[] = [];

  if (config.nodeEnv === 'production') {
    if (!config.paddle.apiKey) {
      errors.push('PADDLE_API_KEY is required in production');
    }
    if (!config.paddle.webhookSecret) {
      errors.push('PADDLE_WEBHOOK_SECRET is required in production');
    }
    if (!config.paddle.environment) {
      errors.push('PADDLE_ENVIRONMENT is required in production');
    }
    if (!config.ai.geminiApiKey) {
      errors.push('GEMINI_API_KEY is required in production');
    }

    // Plaid integration secrets — validated at call time by PlaidService constructor.
    // Not required at startup: the app runs fine without them and Plaid features
    // are simply unavailable until the secrets are configured.
    if (env.PLAID_CLIENT_ID && !env.PLAID_SECRET) {
      errors.push('PLAID_SECRET is required when PLAID_CLIENT_ID is set');
    }
    if (env.PLAID_CLIENT_ID && !env.PLAID_ENCRYPTION_KEY) {
      errors.push(
        'PLAID_ENCRYPTION_KEY is required when PLAID_CLIENT_ID is set',
      );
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

// Backward compatibility export for simpler access
export const env = {
  PORT: config.port,
  NODE_ENV: config.nodeEnv,
  FIREBASE_PROJECT_ID: config.firebase.projectId,
  FIREBASE_DATABASE_ID: config.firebase.databaseId,
  FIREBASE_STORAGE_BUCKET: config.firebase.storageBucket,
  PADDLE_API_KEY: config.paddle.apiKey,
  PADDLE_WEBHOOK_SECRET: config.paddle.webhookSecret,
  PADDLE_ENVIRONMENT: config.paddle.environment,
  GEMINI_API_KEY: config.ai.geminiApiKey,
  FRONTEND_URL: config.frontend.url,
  CLOUD_RUN_REGION: config.cloudRun.region,
  // Plaid configuration (read directly from process.env)
  PLAID_CLIENT_ID: getOptionalEnv('PLAID_CLIENT_ID'),
  PLAID_SECRET: getOptionalEnv('PLAID_SECRET'),
  PLAID_ENV: getOptionalEnv('PLAID_ENV') as
    | 'sandbox'
    | 'development'
    | 'production'
    | undefined,
  PLAID_WEBHOOK_URL: getOptionalEnv('PLAID_WEBHOOK_URL'),
  PLAID_ENCRYPTION_KEY: getOptionalEnv('PLAID_ENCRYPTION_KEY'),
};
