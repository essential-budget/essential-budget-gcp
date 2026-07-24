import type { BenchmarkErrorClassSchema } from './schemas';
import type { z } from 'zod';

export type BenchmarkErrorClass = z.infer<typeof BenchmarkErrorClassSchema>;

export function isRefusalFinishReason(finishReason?: string): boolean {
  if (!finishReason) return false;
  return ['SAFETY', 'BLOCKLIST', 'PROHIBITED_CONTENT', 'RECITATION'].includes(
    finishReason.toUpperCase(),
  );
}

export function classifyBenchmarkError(error: unknown): BenchmarkErrorClass {
  if (
    typeof error === 'object' &&
    error !== null &&
    'name' in error &&
    error.name === 'AbortError'
  ) {
    return 'timeout';
  }
  if (!(error instanceof Error)) return 'unknown';
  const message = error.message.toLowerCase();
  if (message.includes('timeout') || message.includes('timed out')) {
    return 'timeout';
  }
  if (message.includes('safety') || message.includes('refused')) {
    return 'refused';
  }
  return 'provider';
}
