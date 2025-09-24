/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_STRIPE_PRICE_ID?: string;
  readonly VITE_DEV_BYPASS_SUBSCRIPTION?: string;
  readonly VITE_AI_DEBUG_LOGGING?: string;
  readonly VITE_ENV?: string;
  readonly VITE_API_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
