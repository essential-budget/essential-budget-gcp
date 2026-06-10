import type { Context } from 'hono';
import { getCorrelationId } from '../middleware/correlationId';
import type { RepositoryOptions } from '../repositories/base.repository';

/**
 * Get repository options from request context
 * Automatically extracts:
 * - correlationId: for tracing
 * - firebaseUid: from auth token for SSE event routing
 */
export function getRepositoryOptions(c: Context): RepositoryOptions {
  const user = c.get('user') as { uid?: string } | undefined;

  return {
    correlationId: getCorrelationId(c),
    firebaseUid: user?.uid, // Automatically include Firebase UID from auth token
  };
}
