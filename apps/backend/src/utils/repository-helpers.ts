import type { Context } from 'hono';
import { getCorrelationId } from '../middleware/correlationId';
import type { RepositoryOptions } from '../repositories/base.repository';

/**
 * Get repository options with correlation ID from request context
 * This ensures all repository operations are properly traced
 */
export function getRepositoryOptions(c: Context): RepositoryOptions {
  return {
    correlationId: getCorrelationId(c)
  };
}