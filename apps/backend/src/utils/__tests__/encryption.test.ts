/**
 * Unit Tests: Encryption Utilities
 *
 * Tests the AES-256-GCM encryption used for Plaid access tokens:
 * - Encrypt/decrypt roundtrip
 * - Random IV generation
 * - Special character handling
 * - Ciphertext format validation
 * - Tamper detection
 * - Key validation
 */

import { describe, it, expect, beforeAll, afterAll } from 'bun:test';
import { encrypt, decrypt, validateEncryptionKey } from '../encryption';

/**
 * Flip every bit of the first byte of a hex string, so the result is
 * guaranteed to differ from the input.
 *
 * The tamper tests below used to overwrite the first byte with the constant
 * 'ff'. When the value being tampered with already started with 'ff', the
 * "tampered" string was identical to the original, decryption legitimately
 * succeeded, and the test failed. The IV is random per encryption and the auth
 * tag derives from it, so that hit roughly one run in 256 per test: green
 * locally, red in CI at random (observed on PR #573). XOR with 0xff cannot
 * produce the original byte for any input.
 */
function tamperFirstByte(hex: string): string {
  const flipped = (parseInt(hex.slice(0, 2), 16) ^ 0xff)
    .toString(16)
    .padStart(2, '0');
  return flipped + hex.slice(2);
}

describe('Encryption Utils', () => {
  const originalKey = process.env.PLAID_ENCRYPTION_KEY;

  beforeAll(() => {
    // Set test key (32 bytes = 64 hex chars)
    process.env.PLAID_ENCRYPTION_KEY = 'a'.repeat(64);
  });

  afterAll(() => {
    if (originalKey) {
      process.env.PLAID_ENCRYPTION_KEY = originalKey;
    } else {
      delete process.env.PLAID_ENCRYPTION_KEY;
    }
  });

  describe('encrypt/decrypt roundtrip', () => {
    it('should encrypt and decrypt a string correctly', () => {
      const plaintext = 'access-sandbox-abc123-test-token';

      const encrypted = encrypt(plaintext);
      const decrypted = decrypt(encrypted);

      expect(decrypted).toBe(plaintext);
    });

    it('should produce different ciphertext each time (random IV)', () => {
      const plaintext = 'test-token';

      const encrypted1 = encrypt(plaintext);
      const encrypted2 = encrypt(plaintext);

      expect(encrypted1).not.toBe(encrypted2);

      // But both should decrypt to same value
      expect(decrypt(encrypted1)).toBe(plaintext);
      expect(decrypt(encrypted2)).toBe(plaintext);
    });

    it('should handle special characters', () => {
      const plaintext = 'token-with-special!@#$%^&*()_+-={}[]|:;"\'<>,.?/~`';

      const encrypted = encrypt(plaintext);
      const decrypted = decrypt(encrypted);

      expect(decrypted).toBe(plaintext);
    });

    it('should handle empty string', () => {
      const plaintext = '';

      const encrypted = encrypt(plaintext);
      const decrypted = decrypt(encrypted);

      expect(decrypted).toBe(plaintext);
    });

    it('should handle long strings', () => {
      const plaintext = 'a'.repeat(10000);

      const encrypted = encrypt(plaintext);
      const decrypted = decrypt(encrypted);

      expect(decrypted).toBe(plaintext);
    });

    it('should handle unicode characters', () => {
      const plaintext = 'test-日本語-emoji-🎉-token';

      const encrypted = encrypt(plaintext);
      const decrypted = decrypt(encrypted);

      expect(decrypted).toBe(plaintext);
    });

    it('should handle newlines and whitespace', () => {
      const plaintext = 'token\nwith\nnewlines\tand\ttabs  and spaces';

      const encrypted = encrypt(plaintext);
      const decrypted = decrypt(encrypted);

      expect(decrypted).toBe(plaintext);
    });
  });

  describe('ciphertext format', () => {
    it('should produce ciphertext in iv:authTag:encrypted format', () => {
      const encrypted = encrypt('test');
      const parts = encrypted.split(':');

      expect(parts.length).toBe(3);
      expect(parts[0].length).toBe(32); // 16 bytes = 32 hex chars (IV)
      expect(parts[1].length).toBe(32); // 16 bytes = 32 hex chars (auth tag)
      expect(parts[2].length).toBeGreaterThan(0); // Encrypted data
    });

    it('should only contain hex characters', () => {
      const encrypted = encrypt('test-token-12345');
      const parts = encrypted.split(':');

      for (const part of parts) {
        expect(part).toMatch(/^[0-9a-f]+$/);
      }
    });

    it('should produce longer ciphertext for longer plaintext', () => {
      const short = encrypt('a');
      const long = encrypt('a'.repeat(100));

      const shortCiphertext = short.split(':')[2];
      const longCiphertext = long.split(':')[2];

      expect(longCiphertext.length).toBeGreaterThan(shortCiphertext.length);
    });
  });

  describe('error handling', () => {
    it('should throw on invalid ciphertext format (single part)', () => {
      expect(() => decrypt('invalid')).toThrow();
    });

    it('should throw on invalid ciphertext format (two parts)', () => {
      expect(() => decrypt('a:b')).toThrow();
    });

    it('should throw on empty string', () => {
      expect(() => decrypt('')).toThrow();
    });

    it('should throw on invalid IV length', () => {
      // IV should be 32 hex chars (16 bytes), using 16 here
      const badIV =
        'a'.repeat(16) + ':' + 'b'.repeat(32) + ':' + 'c'.repeat(16);
      expect(() => decrypt(badIV)).toThrow();
    });

    it('should throw on invalid auth tag length', () => {
      // Auth tag should be 32 hex chars (16 bytes), using 16 here
      const badAuthTag =
        'a'.repeat(32) + ':' + 'b'.repeat(16) + ':' + 'c'.repeat(16);
      expect(() => decrypt(badAuthTag)).toThrow();
    });

    it('should throw on tampered ciphertext', () => {
      const encrypted = encrypt('test');
      const parts = encrypted.split(':');

      // Tamper with encrypted data
      const tampered = `${parts[0]}:${parts[1]}:${tamperFirstByte(parts[2])}`;

      expect(tampered).not.toBe(encrypted);
      expect(() => decrypt(tampered)).toThrow();
    });

    it('should throw on tampered auth tag', () => {
      const encrypted = encrypt('test');
      const parts = encrypted.split(':');

      // Tamper with auth tag
      const tampered = `${parts[0]}:${tamperFirstByte(parts[1])}:${parts[2]}`;

      expect(tampered).not.toBe(encrypted);
      expect(() => decrypt(tampered)).toThrow();
    });

    it('should throw on tampered IV', () => {
      const encrypted = encrypt('test');
      const parts = encrypted.split(':');

      // Tamper with IV
      const tampered = `${tamperFirstByte(parts[0])}:${parts[1]}:${parts[2]}`;

      expect(tampered).not.toBe(encrypted);
      expect(() => decrypt(tampered)).toThrow();
    });
  });

  describe('validateEncryptionKey', () => {
    it('should return true for valid 64-char hex key', () => {
      process.env.PLAID_ENCRYPTION_KEY = 'a'.repeat(64);
      expect(validateEncryptionKey()).toBe(true);
    });

    it('should return true for mixed case hex key', () => {
      process.env.PLAID_ENCRYPTION_KEY = 'aAbBcCdDeEfF0123456789'
        .repeat(3)
        .slice(0, 64);
      expect(validateEncryptionKey()).toBe(true);
    });

    it('should return false for missing key', () => {
      const original = process.env.PLAID_ENCRYPTION_KEY;
      delete process.env.PLAID_ENCRYPTION_KEY;

      expect(validateEncryptionKey()).toBe(false);

      process.env.PLAID_ENCRYPTION_KEY = original;
    });

    it('should return false for too-short key', () => {
      process.env.PLAID_ENCRYPTION_KEY = 'a'.repeat(32);
      expect(validateEncryptionKey()).toBe(false);

      // Restore valid key for other tests
      process.env.PLAID_ENCRYPTION_KEY = 'a'.repeat(64);
    });

    it('should return false for too-long key', () => {
      process.env.PLAID_ENCRYPTION_KEY = 'a'.repeat(128);
      expect(validateEncryptionKey()).toBe(false);

      // Restore valid key for other tests
      process.env.PLAID_ENCRYPTION_KEY = 'a'.repeat(64);
    });

    it('should return false for non-hex characters', () => {
      process.env.PLAID_ENCRYPTION_KEY = 'g'.repeat(64); // 'g' is not hex
      expect(validateEncryptionKey()).toBe(false);

      // Restore valid key for other tests
      process.env.PLAID_ENCRYPTION_KEY = 'a'.repeat(64);
    });

    it('should return false for empty string', () => {
      process.env.PLAID_ENCRYPTION_KEY = '';
      expect(validateEncryptionKey()).toBe(false);

      // Restore valid key for other tests
      process.env.PLAID_ENCRYPTION_KEY = 'a'.repeat(64);
    });
  });
});
