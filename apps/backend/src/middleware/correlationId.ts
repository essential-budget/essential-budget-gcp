import { Context, Next } from 'hono';

export interface CorrelationContext {
  correlationId: string;
  startTime: number;
}

/**
 * Validates correlation ID to prevent injection attacks
 * Only allows alphanumeric characters, hyphens, and underscores
 * Maximum length of 128 characters
 */
function validateCorrelationId(id: string): string | null {
  // Strict validation: UUID format or alphanumeric with hyphens/underscores
  const correlationIdPattern = /^[a-zA-Z0-9_-]{1,128}$/;

  if (!id || !correlationIdPattern.test(id)) {
    return null;
  }

  // Additional check for common injection patterns
  const dangerousPatterns = [
    /<script/i,
    /javascript:/i,
    /on\w+=/i,
    /[<>'"]/,
    /\${/,
    /\\/,
    /\0/,
  ];

  for (const pattern of dangerousPatterns) {
    if (pattern.test(id)) {
      console.warn(`Rejected potentially malicious correlation ID: ${id.substring(0, 20)}...`);
      return null;
    }
  }

  return id;
}

/**
 * Correlation ID middleware for request tracing
 * Requires a valid correlation ID on every request
 * Returns 400 Bad Request without details if missing or invalid
 */
export async function correlationIdMiddleware(c: Context, next: Next) {
  // Check for correlation ID in headers
  const headerValue =
    c.req.header('x-correlation-id') ||
    c.req.header('x-request-id') ||
    c.req.header('x-trace-id');

  // Missing correlation ID - generate one in development, require in production
  let correlationId: string;

  if (!headerValue) {
    if (process.env.NODE_ENV === 'production') {
      return c.json({ error: 'Bad Request' }, 400);
    }
    // Generate a correlation ID in development
    correlationId = `${Date.now().toString(36)}-${Math.random().toString(36).substring(2, 9)}`;
  } else {
    // Validate the provided correlation ID
    const validatedId = validateCorrelationId(headerValue);

    // Invalid correlation ID - return generic bad request
    if (!validatedId) {
      return c.json({ error: 'Bad Request' }, 400);
    }

    correlationId = validatedId;
  }

  // Store in context for use throughout request lifecycle
  c.set('correlationId', correlationId);
  c.set('startTime', Date.now());

  // Add to response headers
  c.header('x-correlation-id', correlationId);

  // Log request start if tracing is enabled
  if (process.env.ENABLE_TRACING === 'true') {
    console.log(`[${correlationId}] ${c.req.method} ${c.req.path} - Request started`);
  }

  try {
    await next();

    // Log request completion if tracing is enabled
    if (process.env.ENABLE_TRACING === 'true') {
      const duration = Date.now() - c.get('startTime');
      const status = c.res.status;
      console.log(`[${correlationId}] ${c.req.method} ${c.req.path} - Completed with ${status} in ${duration}ms`);
    }
  } catch (error) {
    // Log error with correlation ID
    const duration = Date.now() - c.get('startTime');
    console.error(`[${correlationId}] ${c.req.method} ${c.req.path} - Error after ${duration}ms:`, error);
    throw error;
  }
}

/**
 * Helper to get correlation ID from context
 */
export function getCorrelationId(c: Context): string {
  return c.get('correlationId') || 'unknown';
}