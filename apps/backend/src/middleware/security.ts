import { createMiddleware } from 'hono/factory';
import type { Context } from 'hono';

/**
 * Security middleware for Hono API routes
 * Enforces security headers and content size limits
 */
export const securityMiddleware = createMiddleware(async (c: Context, next) => {
  // Check content length for file uploads (2MB limit by default)
  const contentLength = c.req.header('content-length');
  if (contentLength && parseInt(contentLength) > 2 * 1024 * 1024) {
    return c.json({ error: 'File size exceeds 2MB limit' }, 413);
  }

  // Continue to next middleware/handler
  await next();

  // Set security headers on the response
  c.header('X-Content-Type-Options', 'nosniff');
  c.header('X-Frame-Options', 'DENY');
  c.header('X-XSS-Protection', '1; mode=block');
  c.header('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  c.header('Referrer-Policy', 'strict-origin-when-cross-origin');

  // Content Security Policy for API responses
  c.header(
    'Content-Security-Policy',
    "default-src 'self'; script-src 'none'; style-src 'none'; img-src 'none';",
  );
});

/**
 * File validation for uploads
 */
export function validateFileUpload(
  file: File,
  allowedTypes: string[] = [
    'application/pdf',
    'text/csv',
    'application/json',
    'image/jpeg',
    'image/png',
  ],
  maxSize: number = 2 * 1024 * 1024, // 2MB
): { valid: boolean; error?: string } {
  // Check file size
  if (file.size > maxSize) {
    return {
      valid: false,
      error: `File size ${(file.size / 1024 / 1024).toFixed(2)}MB exceeds maximum of ${(maxSize / 1024 / 1024).toFixed(2)}MB`,
    };
  }

  // Check file type
  if (!allowedTypes.includes(file.type)) {
    return {
      valid: false,
      error: `File type ${file.type} is not allowed. Allowed types: ${allowedTypes.join(', ')}`,
    };
  }

  // Additional security checks
  const fileName = file.name.toLowerCase();
  const dangerousExtensions = [
    '.exe',
    '.dll',
    '.bat',
    '.sh',
    '.app',
    '.dmg',
    '.msi',
    '.cmd',
  ];

  if (dangerousExtensions.some((ext) => fileName.endsWith(ext))) {
    return {
      valid: false,
      error: 'Potentially dangerous file type detected',
    };
  }

  return { valid: true };
}

/**
 * Magic byte signatures for file type validation
 * Validates that file content matches declared MIME type
 */
const FILE_SIGNATURES: Record<string, Uint8Array> = {
  'image/jpeg': new Uint8Array([0xff, 0xd8, 0xff]),
  'image/png': new Uint8Array([0x89, 0x50, 0x4e, 0x47]),
  'image/gif': new Uint8Array([0x47, 0x49, 0x46]),
  'application/pdf': new Uint8Array([0x25, 0x50, 0x44, 0x46]),
};

/**
 * Validate file content matches declared MIME type using magic bytes
 * Prevents malicious files disguised with fake extensions/MIME types
 *
 * @param buffer - File content as Uint8Array
 * @param declaredMimeType - The MIME type claimed by the upload
 * @returns true if content matches declared type, false otherwise
 */
export function validateFileContent(
  buffer: Uint8Array,
  declaredMimeType: string,
): boolean {
  const signature = FILE_SIGNATURES[declaredMimeType];

  // If we don't have a signature for this type, we can't validate it
  // Return false to be secure by default - only allow known types
  if (!signature) {
    return false;
  }

  // Check if buffer is long enough
  if (buffer.length < signature.length) {
    return false;
  }

  // Compare magic bytes
  for (let i = 0; i < signature.length; i++) {
    if (buffer[i] !== signature[i]) {
      return false;
    }
  }

  return true;
}
