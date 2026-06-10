/**
 * Correlation ID Middleware Factory
 *
 * Creates Hono middleware that validates/generates correlation IDs for request tracing.
 */

import type { Context, Next } from 'hono';
import type { CorrelationIdConfig } from '../../types.js';

function validateCorrelationId(id: string): string | null {
  const pattern = /^[a-zA-Z0-9_-]{1,128}$/;
  if (!id || !pattern.test(id)) return null;

  const dangerousPatterns = [
    /<script/i,
    /javascript:/i,
    /on\w+=/i,
    /[<>'"]/,
    /\${/,
    /\\/,
    /\0/,
  ];

  for (const p of dangerousPatterns) {
    if (p.test(id)) return null;
  }

  return id;
}

function generateCorrelationId(): string {
  return `auto-${Date.now()}-${Math.random().toString(36).substring(2, 10)}`;
}

export function createCorrelationIdMiddleware(config?: CorrelationIdConfig) {
  const exemptPaths = config?.exemptPaths ?? [];
  const headerNames = config?.headerNames ?? [
    'x-correlation-id',
    'x-request-id',
    'x-trace-id',
  ];

  function isExemptPath(path: string): boolean {
    return exemptPaths.some((exempt) => path.startsWith(exempt));
  }

  return async function correlationIdMiddleware(c: Context, next: Next) {
    const path = c.req.path;

    let headerValue: string | undefined;
    for (const name of headerNames) {
      headerValue = c.req.header(name);
      if (headerValue) break;
    }

    let correlationId: string | null = null;

    if (headerValue) {
      correlationId = validateCorrelationId(headerValue);
      if (!correlationId) {
        return c.json({ error: 'Bad Request' }, 400);
      }
    } else {
      correlationId = generateCorrelationId();
    }

    c.set('correlationId', correlationId);
    c.set('startTime', Date.now());
    c.header('x-correlation-id', correlationId);

    await next();
  };
}

export function getCorrelationId(c: Context): string {
  return c.get('correlationId') || 'unknown';
}
