/// <reference types="vitest" />

import legacy from '@vitejs/plugin-legacy';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import path from 'path';

// https://vitejs.dev/config/
export default defineConfig(({ mode }) => ({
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
        // In production build, remove localhost from connect-src
        if (mode === 'production') {
          return html.replace('http://localhost:* ', '');
        }
        return html;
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
}));
