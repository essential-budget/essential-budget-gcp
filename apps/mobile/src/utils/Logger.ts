/**
 * Logger Utility
 *
 * Provides conditional logging that:
 * - Works in development (localhost)
 * - Is silenced in production builds
 * - Maintains same console.* API
 *
 * Usage:
 *   import { logger } from '@/utils/Logger';
 *   logger.log('message');
 *   logger.error('error', error);
 */

// Only log in development
const isDevelopment =
  typeof window !== 'undefined' &&
  (window.location.hostname === 'localhost' ||
    window.location.hostname === '127.0.0.1' ||
    import.meta.env.DEV);

/**
 * Development-only logger
 * All methods are no-ops in production
 */
export const logger = {
  log: (...args: any[]): void => {
    if (isDevelopment) {
      console.log(...args);
    }
  },

  error: (...args: any[]): void => {
    if (isDevelopment) {
      console.error(...args);
    }
  },

  warn: (...args: any[]): void => {
    if (isDevelopment) {
      console.warn(...args);
    }
  },

  info: (...args: any[]): void => {
    if (isDevelopment) {
      console.info(...args);
    }
  },

  debug: (...args: any[]): void => {
    if (isDevelopment) {
      console.debug(...args);
    }
  },

  table: (...args: any[]): void => {
    if (isDevelopment) {
      console.table(...args);
    }
  },

  dir: (...args: any[]): void => {
    if (isDevelopment) {
      console.dir(...args);
    }
  },

  group: (label?: string): void => {
    if (isDevelopment) {
      console.group(label);
    }
  },

  groupEnd: (): void => {
    if (isDevelopment) {
      console.groupEnd();
    }
  },
};
