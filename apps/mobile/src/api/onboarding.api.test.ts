/**
 * onboarding.api createSampleBudget: the sample-budget response wire carries
 * `flowCount` since slice 5.1 (formerly `itemCount`); failures map to the
 * `{ success: false, error, code }` shape.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createSampleBudget } from './onboarding.api';

const { mockFetchWithAuth } = vi.hoisted(() => ({
  mockFetchWithAuth: vi.fn(),
}));

vi.mock('@/services/api/fetchWithAuth', () => ({
  fetchWithAuth: mockFetchWithAuth,
}));

beforeEach(() => {
  mockFetchWithAuth.mockReset();
});

describe('createSampleBudget', () => {
  it('returns the flowCount-keyed result on success', async () => {
    mockFetchWithAuth.mockResolvedValue({
      ok: true,
      json: async () => ({
        success: true,
        budgetId: 'b-1',
        accountCount: 2,
        categoryCount: 5,
        flowCount: 7,
      }),
    } as unknown as Response);

    const result = await createSampleBudget();
    expect(result).toEqual({
      success: true,
      budgetId: 'b-1',
      accountCount: 2,
      categoryCount: 5,
      flowCount: 7,
    });
  });

  it('maps a server rejection to the error shape with its code', async () => {
    mockFetchWithAuth.mockResolvedValue({
      ok: false,
      json: async () => ({
        success: false,
        error: 'User already has budgets',
        code: 'BUDGETS_EXIST',
      }),
    } as unknown as Response);

    const result = await createSampleBudget();
    expect(result).toEqual({
      success: false,
      error: 'User already has budgets',
      code: 'BUDGETS_EXIST',
    });
  });
});
