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
  admin: {
    emails?: string;
  };
  marketIntelligence: {
    redditClientId?: string;
    redditClientSecret?: string;
    redditRefreshToken?: string;
    youtubeApiKey?: string;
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

  // Stripe configuration (from Secret Manager in production)
  stripe: {
    secretKey: getOptionalEnv('STRIPE_SECRET_KEY'),
    webhookSecret: getOptionalEnv('STRIPE_WEBHOOK_SECRET'),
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
    serviceUrl: getOptionalEnv('ADMIN_CLOUD_RUN_SERVICE_URL'),
    region: getOptionalEnv('CLOUD_RUN_REGION') || 'us-central1',
  },

  // Admin configuration
  admin: {
    emails: getOptionalEnv('ADMIN_EMAILS'),
  },

  // Market Intelligence APIs
  marketIntelligence: {
    redditClientId: getOptionalEnv('ADMIN_REDDIT_CLIENT_ID'),
    redditClientSecret: getOptionalEnv('ADMIN_REDDIT_CLIENT_SECRET'),
    redditRefreshToken: getOptionalEnv('ADMIN_REDDIT_REFRESH_TOKEN'),
    youtubeApiKey: getOptionalEnv('ADMIN_YOUTUBE_API_KEY'),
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

// Backward compatibility export for simpler access
export const env = {
  PORT: config.port,
  NODE_ENV: config.nodeEnv,
  FIREBASE_PROJECT_ID: config.firebase.projectId,
  FIREBASE_DATABASE_ID: config.firebase.databaseId,
  FIREBASE_STORAGE_BUCKET: config.firebase.storageBucket,
  STRIPE_SECRET_KEY: config.stripe.secretKey,
  STRIPE_WEBHOOK_SECRET: config.stripe.webhookSecret,
  GEMINI_API_KEY: config.ai.geminiApiKey,
  FRONTEND_URL: config.frontend.url,
  ADMIN_CLOUD_RUN_SERVICE_URL: config.cloudRun.serviceUrl,
  CLOUD_RUN_REGION: config.cloudRun.region,
  ADMIN_EMAILS: config.admin.emails?.split(',').filter(Boolean) || [],
  ADMIN_REDDIT_CLIENT_ID: config.marketIntelligence.redditClientId,
  ADMIN_REDDIT_CLIENT_SECRET: config.marketIntelligence.redditClientSecret,
  ADMIN_REDDIT_REFRESH_TOKEN: config.marketIntelligence.redditRefreshToken,
  ADMIN_YOUTUBE_API_KEY: config.marketIntelligence.youtubeApiKey,
};
