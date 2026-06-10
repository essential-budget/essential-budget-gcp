/**
 * Generate a unique correlation ID for request tracing.
 * Single source of truth for the ID format; the same format is used by
 * HttpClient, the React useApiRequest adapter, and app-level HTTP helpers
 * so that SSE mutation-confirmation matching never sees mixed formats.
 */
export function generateCorrelationId(): string {
  return `${Date.now()}-${Math.random().toString(36).substring(2, 11)}`;
}
