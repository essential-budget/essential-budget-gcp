/// <reference types="@capawesome/capacitor-android-edge-to-edge-support" />
import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'app.eb',
  appName: 'Easiest Budget',
  webDir: 'dist',
  plugins: {
    FirebaseAuthentication: {
      skipNativeAuth: false,
      providers: ['google.com'],
      serverClientId:
        '000000000000-your-oauth-client-id.apps.googleusercontent.com',
    },

    // EdgeToEdge plugin configuration - handles Android 15 edge-to-edge
    EdgeToEdge: {
      backgroundColor: '#ffffff', // Default/fallback color only (themes handled in code)
    },

    // Minimal StatusBar config since EdgeToEdge handles background
    StatusBar: {
      overlaysWebView: false,
      style: 'LIGHT', // Default style only (themes handled in code)
    },

    // Keyboard plugin configuration (recommended by EdgeToEdge docs)
    Keyboard: {
      resizeOnFullScreen: false, // Important: prevents conflicts with EdgeToEdge
    },
  },

  // Server configuration for development
  server: {
    androidScheme: 'https',
    cleartext: true,
  },
};

export default config;
