/// <reference types="vitest" />

import legacy from '@vitejs/plugin-legacy';
import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv } from 'vite';
import path from 'path';

// https://vitejs.dev/config/
export default defineConfig(({ mode }) => {
  // Load env file based on `mode` in the current working directory.
  // Set the third parameter to '' to load all env regardless of the `VITE_` prefix.
  const env = loadEnv(mode, process.cwd(), '');

  // Use environment variable for backend URL (same as the app uses)
  const getBackendUrl = () => {
    // VITE_BACKEND_URL is required for all environments - no fallbacks
    if (!env.VITE_BACKEND_URL) {
      throw new Error('VITE_BACKEND_URL environment variable is required');
    }
    return env.VITE_BACKEND_URL;
  };

  // Use environment variable for Firebase project ID
  const getFirebaseProjectId = () => {
    // VITE_FIREBASE_PROJECT_ID is required - no fallbacks
    if (!env.VITE_FIREBASE_PROJECT_ID) {
      throw new Error('VITE_FIREBASE_PROJECT_ID environment variable is required');
    }
    return env.VITE_FIREBASE_PROJECT_ID;
  };

  return {
    server: {
      port: 4000,
      strictPort: true, // Fail if port is already in use instead of auto-incrementing
    },
    plugins: [
      react(),
      legacy(),
      {
        name: 'html-transform',
        transformIndexHtml(html: string) {
          let transformedHtml = html;

          // Replace backend URL placeholder with actual URL
          const backendUrl = getBackendUrl();
          transformedHtml = transformedHtml.replace('BACKEND_URL_PLACEHOLDER', backendUrl);

          // Replace Firebase project ID placeholder with actual project ID
          const firebaseProjectId = getFirebaseProjectId();
          transformedHtml = transformedHtml.replace(/FIREBASE_PROJECT_ID_PLACEHOLDER/g, firebaseProjectId);

          // In production, also remove localhost from connect-src
          if (mode === 'production') {
            transformedHtml = transformedHtml.replace('http://localhost:* ', '');
          }

          return transformedHtml;
        },
      },
    ],
  test: {
    globals: true,
    environment: 'jsdom',
    setupFiles: './src/setupTests.ts',
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
      '@my-eb-app/shared': path.resolve(__dirname, '../../packages/shared/dist'),
    },
  },
  css: {
    preprocessorOptions: {
      scss: {
        logger: {
          warn: () => {},
        },
      },
    },
  },
  };
});
