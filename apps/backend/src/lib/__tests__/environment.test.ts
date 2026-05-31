import { describe, test, expect, afterEach } from 'bun:test';
import { isDevelopment } from '../config/environment';

/**
 * Locks the security-critical contract of the is-dev helper: development is
 * ONLY the exact string 'development'. An unset/typo'd NODE_ENV must never be
 * treated as development, so a missing env var cannot silently unlock
 * development-only behavior (the H1 footgun class).
 */
const ORIGINAL_NODE_ENV = process.env.NODE_ENV;

describe('isDevelopment — is-dev standardization (H1)', () => {
  afterEach(() => {
    // Restore so other test files (which assume preload's NODE_ENV=development)
    // are unaffected by the values toggled here.
    if (ORIGINAL_NODE_ENV === undefined) {
      delete process.env.NODE_ENV;
    } else {
      process.env.NODE_ENV = ORIGINAL_NODE_ENV;
    }
  });

  test('true only for the exact string "development"', () => {
    process.env.NODE_ENV = 'development';
    expect(isDevelopment()).toBe(true);
  });

  test('false for production', () => {
    process.env.NODE_ENV = 'production';
    expect(isDevelopment()).toBe(false);
  });

  test('false for an UNSET NODE_ENV (unset is never development)', () => {
    delete process.env.NODE_ENV;
    expect(isDevelopment()).toBe(false);
  });

  test('false for other / typo / case-mismatched values', () => {
    for (const value of ['test', 'dev', 'Development', 'DEVELOPMENT', '']) {
      process.env.NODE_ENV = value;
      expect(isDevelopment()).toBe(false);
    }
  });
});
