/**
 * AES-256-GCM encryption utilities for Plaid access tokens
 *
 * Format: "{iv_hex}:{auth_tag_hex}:{ciphertext_hex}"
 *
 * Security requirements:
 * - Generate fresh random IV for each encryption
 * - Use 16-byte IV (128 bits)
 * - Use 16-byte auth tag (128 bits)
 * - Key must be 32 bytes (256 bits)
 */
import { createCipheriv, createDecipheriv, randomBytes } from 'crypto';

const ALGORITHM = 'aes-256-gcm';
const IV_LENGTH = 16;
const AUTH_TAG_LENGTH = 16;
const KEY_LENGTH = 32;

/**
 * Gets and validates the encryption key from environment
 * @throws Error if PLAID_ENCRYPTION_KEY is not set or invalid
 */
function getEncryptionKey(): Buffer {
  const keyHex = process.env.PLAID_ENCRYPTION_KEY;

  if (!keyHex) {
    throw new Error(
      'PLAID_ENCRYPTION_KEY environment variable is not set. ' +
        "Generate a key with: node -e \"console.log(require('crypto').randomBytes(32).toString('hex'))\"",
    );
  }

  if (keyHex.length !== KEY_LENGTH * 2) {
    throw new Error(
      `PLAID_ENCRYPTION_KEY must be ${KEY_LENGTH * 2} hex characters (${KEY_LENGTH} bytes). ` +
        `Got ${keyHex.length} characters.`,
    );
  }

  if (!/^[0-9a-fA-F]+$/.test(keyHex)) {
    throw new Error('PLAID_ENCRYPTION_KEY must be a valid hexadecimal string.');
  }

  return Buffer.from(keyHex, 'hex');
}

/**
 * Encrypts plaintext using AES-256-GCM
 * @param plaintext - The string to encrypt
 * @returns Encrypted string in format "iv:authTag:ciphertext" (all hex)
 * @throws Error if PLAID_ENCRYPTION_KEY is not set or invalid
 */
export function encrypt(plaintext: string): string {
  const key = new Uint8Array(getEncryptionKey());
  const iv = new Uint8Array(randomBytes(IV_LENGTH));

  const cipher = createCipheriv(ALGORITHM, key, iv, {
    authTagLength: AUTH_TAG_LENGTH,
  });

  const encryptedPart1 = new Uint8Array(cipher.update(plaintext, 'utf8'));
  const encryptedPart2 = new Uint8Array(cipher.final());
  const encrypted = Buffer.concat([encryptedPart1, encryptedPart2]);

  const authTag = cipher.getAuthTag();

  return `${Buffer.from(iv).toString('hex')}:${authTag.toString('hex')}:${encrypted.toString('hex')}`;
}

/**
 * Decrypts ciphertext encrypted with encrypt()
 * @param ciphertext - String in format "iv:authTag:encrypted" (all hex)
 * @returns Decrypted plaintext
 * @throws Error if decryption fails (invalid key, tampered data, wrong format)
 */
export function decrypt(ciphertext: string): string {
  const key = new Uint8Array(getEncryptionKey());

  const parts = ciphertext.split(':');
  if (parts.length !== 3) {
    throw new Error(
      'Invalid ciphertext format. Expected "iv:authTag:ciphertext" with 3 colon-separated parts.',
    );
  }

  const [ivHex, authTagHex, encryptedHex] = parts;

  if (ivHex.length !== IV_LENGTH * 2) {
    throw new Error(
      `Invalid IV length. Expected ${IV_LENGTH * 2} hex characters.`,
    );
  }

  if (authTagHex.length !== AUTH_TAG_LENGTH * 2) {
    throw new Error(
      `Invalid auth tag length. Expected ${AUTH_TAG_LENGTH * 2} hex characters.`,
    );
  }

  const iv = new Uint8Array(Buffer.from(ivHex, 'hex'));
  const authTag = new Uint8Array(Buffer.from(authTagHex, 'hex'));
  const encrypted = new Uint8Array(Buffer.from(encryptedHex, 'hex'));

  const decipher = createDecipheriv(ALGORITHM, key, iv, {
    authTagLength: AUTH_TAG_LENGTH,
  });

  decipher.setAuthTag(authTag);

  const decryptedPart1 = new Uint8Array(decipher.update(encrypted));
  const decryptedPart2 = new Uint8Array(decipher.final());
  const decrypted = Buffer.concat([decryptedPart1, decryptedPart2]);

  return decrypted.toString('utf8');
}

/**
 * Validates that the encryption key is properly configured
 * @returns true if key is valid 32-byte hex string
 */
export function validateEncryptionKey(): boolean {
  try {
    getEncryptionKey();
    return true;
  } catch {
    return false;
  }
}
