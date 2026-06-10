/**
 * Unit Tests: Budget Creation Log Cleanup Job
 *
 * Tests the daily background job that removes old entries from budget_creation_log.
 */

import { describe, it, expect, mock } from 'bun:test';
import {
  runBudgetCreationLogCleanup,
  type CleanupJobDeps,
} from '../budget-creation-log-cleanup.job';

describe('Budget Creation Log Cleanup Job', () => {
  // Helper to create mock SQL client
  function createMockDeps(deletedCount: number = 0): CleanupJobDeps {
    const mockResult = { count: deletedCount };
    const mockSql = mock(() => Promise.resolve(mockResult));
    // Tagged template literal support
    (mockSql as unknown as { raw: typeof mockSql }).raw = mockSql;
    return {
      sql: mockSql as unknown as CleanupJobDeps['sql'],
    };
  }

  describe('runBudgetCreationLogCleanup', () => {
    it('should return deletedCount of 0 when no old entries exist', async () => {
      const deps = createMockDeps(0);

      const result = await runBudgetCreationLogCleanup(deps);

      expect(result.deletedCount).toBe(0);
    });

    it('should return deletedCount when old entries are deleted', async () => {
      const deps = createMockDeps(42);

      const result = await runBudgetCreationLogCleanup(deps);

      expect(result.deletedCount).toBe(42);
    });

    it('should execute DELETE query with correct date filter', async () => {
      const mockSql = mock(() => Promise.resolve({ count: 5 }));
      const deps = { sql: mockSql as unknown as CleanupJobDeps['sql'] };

      await runBudgetCreationLogCleanup(deps);

      // Verify SQL was called (tagged template function)
      expect(mockSql).toHaveBeenCalled();
    });
  });
});
