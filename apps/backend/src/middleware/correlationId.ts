/**
 * Correlation ID middleware — thin wrapper around the library.
 *
 * Injects app-specific exempt paths. All validation, generation,
 * and context storage is handled by the library.
 */

import {
  createCorrelationIdMiddleware,
  getCorrelationId as _getCorrelationId,
} from '@eb-app/sse-server/hono';
import type { Context } from 'hono';

export const correlationIdMiddleware = createCorrelationIdMiddleware({
  exemptPaths: [
    '/api/sys-check-',
    '/api/stats-',
    '/cron/',
    '/api/subscription/webhook',
    '/api/geolocation',
  ],
});

export function getCorrelationId(c: Context): string {
  return _getCorrelationId(c);
}
