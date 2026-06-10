/// <reference types="vite/client" />
/// <reference types="vite-plugin-pwa/react" />

// Build-time constants injected by Vite's define option
// Used by VersionUtils.ts for auto-update detection
declare const __APP_VERSION__: string;

interface ImportMetaEnv {
  // Backend Configuration (required for all environments)
  readonly VITE_BACKEND_URL: string;

  // Firebase Configuration (all required)
  readonly VITE_FIREBASE_API_KEY: string;
  readonly VITE_FIREBASE_AUTH_DOMAIN: string;
  readonly VITE_FIREBASE_PROJECT_ID: string;
  readonly VITE_FIREBASE_STORAGE_BUCKET: string;
  readonly VITE_FIREBASE_MESSAGING_SENDER_ID: string;
  readonly VITE_FIREBASE_APP_ID: string;
  readonly VITE_FIREBASE_DATABASE_ID?: string;
  // Web Push certificate public key (Firebase console > Cloud Messaging).
  // Plain client config, not a secret. Optional: push is disabled without it.
  readonly VITE_FIREBASE_VAPID_KEY?: string;

  // Paddle Configuration
  readonly VITE_PADDLE_CLIENT_TOKEN?: string;
  readonly VITE_PADDLE_ENVIRONMENT?: 'sandbox' | 'production';
  readonly VITE_PADDLE_PREMIUM_PRICE_ID?: string;

  // Development Settings
  readonly VITE_DEV_BYPASS_SUBSCRIPTION?: string;
  readonly VITE_AI_DEBUG_LOGGING?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
