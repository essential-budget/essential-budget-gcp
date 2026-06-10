/**
 * Unit Tests: BudgetApiService
 *
 * Tests optimistic updates for budget creation usage tracking.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Budget } from '@my-eb-app/shared/types/budget-tracker';

// Mock the dependencies before importing BudgetApiService
const mockRequest = vi.fn();
const mockSetBudgets = vi.fn();
const mockSetBudgetCreationUsage = vi.fn();
let mockCurrentBudgets: Budget[] | null = [];
let mockCurrentUsage: { used: number; limit: number } | null = null;

vi.mock('../ApiClient', () => ({
  ApiClient: {
    getInstance: () => ({
      request: mockRequest,
    }),
  },
}));

vi.mock('../EntityStateStore', () => ({
  EntityStateStore: {
    getInstance: () => ({
      get currentBudgets() {
        return mockCurrentBudgets;
      },
      get currentBudgetCreationUsage() {
        return mockCurrentUsage;
      },
      setBudgets: mockSetBudgets,
      setBudgetCreationUsage: mockSetBudgetCreationUsage,
    }),
  },
}));

vi.mock('@eb-app/sse-client', () => ({
  MutationPipeline: class {
    executeMutation = vi.fn();
  },
}));

// Import after mocks are set up
import { BudgetApiService } from './BudgetApiService';

describe('BudgetApiService', () => {
  let service: BudgetApiService;

  beforeEach(() => {
    vi.clearAllMocks();
    mockCurrentBudgets = [];
    mockCurrentUsage = null;
    // Reset singleton for each test
    // @ts-expect-error - accessing private static for testing
    BudgetApiService.instance = undefined;
    service = BudgetApiService.getInstance();
  });

  describe('createBudget - optimistic usage update', () => {
    const mockBudget: Budget = {
      id: 'budget-123',
      nm: 'Test Budget',
      cur: 'USD',
      sort: 1,
      upd: new Date().toISOString(),
    };

    it('should increment usage count after successful create', async () => {
      mockCurrentUsage = { used: 2, limit: 3 };
      mockRequest.mockResolvedValue(mockBudget);

      await service.createBudget(mockBudget);

      expect(mockSetBudgetCreationUsage).toHaveBeenCalledWith({
        used: 3,
        limit: 3,
      });
    });

    it('should not fail if usage is null', async () => {
      mockCurrentUsage = null;
      mockRequest.mockResolvedValue(mockBudget);

      await service.createBudget(mockBudget);

      expect(mockSetBudgetCreationUsage).not.toHaveBeenCalled();
    });

    it('should increment from 0', async () => {
      mockCurrentUsage = { used: 0, limit: 3 };
      mockRequest.mockResolvedValue(mockBudget);

      await service.createBudget(mockBudget);

      expect(mockSetBudgetCreationUsage).toHaveBeenCalledWith({
        used: 1,
        limit: 3,
      });
    });
  });

  describe('deleteBudget - optimistic usage update', () => {
    it('should decrement usage count after successful delete', async () => {
      mockCurrentUsage = { used: 3, limit: 3 };
      mockCurrentBudgets = [
        { id: 'budget-123', nm: 'Test', cur: 'USD', sort: 1, upd: '' },
      ];
      mockRequest.mockResolvedValue({});

      await service.deleteBudget('budget-123');

      expect(mockSetBudgetCreationUsage).toHaveBeenCalledWith({
        used: 2,
        limit: 3,
      });
    });

    it('should not decrement below 0', async () => {
      mockCurrentUsage = { used: 0, limit: 3 };
      mockCurrentBudgets = [
        { id: 'budget-123', nm: 'Test', cur: 'USD', sort: 1, upd: '' },
      ];
      mockRequest.mockResolvedValue({});

      await service.deleteBudget('budget-123');

      expect(mockSetBudgetCreationUsage).not.toHaveBeenCalled();
    });

    it('should not fail if usage is null', async () => {
      mockCurrentUsage = null;
      mockCurrentBudgets = [
        { id: 'budget-123', nm: 'Test', cur: 'USD', sort: 1, upd: '' },
      ];
      mockRequest.mockResolvedValue({});

      await service.deleteBudget('budget-123');

      expect(mockSetBudgetCreationUsage).not.toHaveBeenCalled();
    });

    it('should decrement from 1 to 0', async () => {
      mockCurrentUsage = { used: 1, limit: 3 };
      mockCurrentBudgets = [
        { id: 'budget-123', nm: 'Test', cur: 'USD', sort: 1, upd: '' },
      ];
      mockRequest.mockResolvedValue({});

      await service.deleteBudget('budget-123');

      expect(mockSetBudgetCreationUsage).toHaveBeenCalledWith({
        used: 0,
        limit: 3,
      });
    });
  });
});
