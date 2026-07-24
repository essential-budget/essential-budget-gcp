import { describe, expect, it, mock, spyOn } from 'bun:test';
import { withRetry } from '../retry';

describe('withRetry attempt boundary', () => {
  it('makes one attempt when a cost-sensitive caller disables retry', async () => {
    const warning = spyOn(console, 'warn').mockImplementation(() => {});
    const error = spyOn(console, 'error').mockImplementation(() => {});
    const operation = mock(async () => {
      throw new Error('provider timeout');
    });
    try {
      const result = await withRetry(operation, {
        operationName: 'single-paid-call',
        maxAttempts: 1,
      });

      expect(operation).toHaveBeenCalledTimes(1);
      expect(result).toEqual({
        success: false,
        error: 'provider timeout',
        attempts: 1,
        wasRetried: false,
        errorCategory: 'transient',
      });
    } finally {
      warning.mockRestore();
      error.mockRestore();
    }
  });
});
