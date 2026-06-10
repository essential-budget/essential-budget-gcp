/**
 * React hook that provides access to a MutationPipeline instance.
 * Convenience wrapper for components that need direct mutation pipeline access.
 */

import { useMemo } from 'react';
import { MutationPipeline } from '../../core/MutationPipeline.js';
import { ApiErrorHandler } from '../../core/ApiErrorHandler.js';

export function useMutationPipeline(
  errorHandler?: ApiErrorHandler,
): MutationPipeline {
  return useMemo(() => new MutationPipeline(errorHandler), [errorHandler]);
}
