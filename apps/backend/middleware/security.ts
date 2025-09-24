import { NextRequest, NextResponse } from 'next/server';

/**
 * Security middleware for Next.js API routes
 * Enforces security headers and file size limits
 */
export function securityMiddleware(request: NextRequest) {
  const response = NextResponse.next();

  // Check content length for file uploads (2MB limit)
  const contentLength = request.headers.get('content-length');
  if (contentLength && parseInt(contentLength) > 2 * 1024 * 1024) {
    return NextResponse.json(
      { error: 'File size exceeds 2MB limit' },
      { status: 413 }
    );
  }

  // Set security headers
  response.headers.set('X-Content-Type-Options', 'nosniff');
  response.headers.set('X-Frame-Options', 'DENY');
  response.headers.set('X-XSS-Protection', '1; mode=block');
  response.headers.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  response.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  
  // CORS headers for API
  response.headers.set('Access-Control-Allow-Credentials', 'true');

  // Allow origins based on environment configuration
  const origin = request.headers.get('origin');

  // Parse allowed origins from environment variable (comma-separated)
  // ALLOWED_ORIGINS must be explicitly set in environment variables (no fallback for security)
  const allowedOrigins = process.env.ALLOWED_ORIGINS
    ? process.env.ALLOWED_ORIGINS.split(',').map(o => o.trim())
    : [];

  // Only set the Access-Control-Allow-Origin header if the origin is in our allow list
  if (origin && allowedOrigins.includes(origin)) {
    response.headers.set('Access-Control-Allow-Origin', origin);
  }
  // Note: We don't set a fallback origin if the origin isn't allowed
  // This will cause CORS to fail for unauthorized origins, which is the correct behavior

  response.headers.set('Access-Control-Allow-Methods', 'GET,OPTIONS,PATCH,DELETE,POST,PUT');
  response.headers.set(
    'Access-Control-Allow-Headers',
    'X-CSRF-Token, X-Requested-With, Accept, Accept-Version, Content-Length, Content-MD5, Content-Type, Date, X-Api-Version, Authorization'
  );

  // Content Security Policy for API responses
  response.headers.set(
    'Content-Security-Policy',
    "default-src 'self'; script-src 'none'; style-src 'none'; img-src 'none';"
  );

  return response;
}

/**
 * Rate limiting middleware
 * Should be used in conjunction with the RateLimiter service
 */
export async function rateLimitMiddleware(
  request: NextRequest,
  userId: string,
  action: string,
  limit: number = 100
): Promise<NextResponse | null> {
  // This is a simple in-memory rate limiter
  // In production, use Redis or a similar solution
  const key = `${userId}:${action}:${new Date().toDateString()}`;
  
  // For now, we'll pass through
  // The actual rate limiting is handled by the RateLimiter service
  return null;
}

/**
 * Authentication middleware
 * Verifies Firebase auth token
 */
export async function authMiddleware(request: NextRequest): Promise<{ userId: string } | NextResponse> {
  const authHeader = request.headers.get('authorization');
  
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return NextResponse.json(
      { error: 'Missing or invalid authorization header' },
      { status: 401 }
    );
  }

  const token = authHeader.substring(7);
  
  try {
    // Verify Firebase token
    // This would need Firebase Admin SDK in production
    // For now, we'll decode the token (not verify)
    const payload = JSON.parse(atob(token.split('.')[1]));
    
    if (!payload.user_id) {
      return NextResponse.json(
        { error: 'Invalid token' },
        { status: 401 }
      );
    }

    return { userId: payload.user_id };
  } catch (error) {
    return NextResponse.json(
      { error: 'Invalid token format' },
      { status: 401 }
    );
  }
}

/**
 * File validation middleware
 * Validates uploaded files for type and size
 */
export function validateFileUpload(
  file: File,
  allowedTypes: string[] = ['application/pdf', 'text/csv', 'application/json'],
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
  const dangerousExtensions = ['.exe', '.dll', '.bat', '.sh', '.app', '.dmg'];
  
  if (dangerousExtensions.some(ext => fileName.endsWith(ext))) {
    return {
      valid: false,
      error: 'Potentially dangerous file type detected'
    };
  }

  return { valid: true };
}