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
    return c.json(
      { error: 'File size exceeds 2MB limit' },
      413
    );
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
    "default-src 'self'; script-src 'none'; style-src 'none'; img-src 'none';"
  );
});

/**
 * File validation for uploads
 */
export function validateFileUpload(
  file: File,
  allowedTypes: string[] = ['application/pdf', 'text/csv', 'application/json', 'image/jpeg', 'image/png'],
  maxSize: number = 2 * 1024 * 1024 // 2MB
): { valid: boolean; error?: string } {
  // Check file size
  if (file.size > maxSize) {
    return {
      valid: false,
      error: `File size ${(file.size / 1024 / 1024).toFixed(2)}MB exceeds maximum of ${(maxSize / 1024 / 1024).toFixed(2)}MB`
    };
  }

  // Check file type
  if (!allowedTypes.includes(file.type)) {
    return {
      valid: false,
      error: `File type ${file.type} is not allowed. Allowed types: ${allowedTypes.join(', ')}`
    };
  }

  // Additional security checks
  const fileName = file.name.toLowerCase();
  const dangerousExtensions = ['.exe', '.dll', '.bat', '.sh', '.app', '.dmg', '.msi', '.cmd'];

  if (dangerousExtensions.some(ext => fileName.endsWith(ext))) {
    return {
      valid: false,
      error: 'Potentially dangerous file type detected'
    };
  }

  return { valid: true };
}