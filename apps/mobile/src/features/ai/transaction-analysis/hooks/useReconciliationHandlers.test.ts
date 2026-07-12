import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import type { Flow, FlowEvent } from '@my-eb-app/shared/types/budget-tracker';
import {
  useReconciliationHandlers,
  handlePlannerResult,
  buildFileTransactions,
} from './useReconciliationHandlers';

// --- handlePlannerResult (pure dispatcher) ---

function makeUi() {
  return {
    setError: vi.fn(),
    showInfo: vi.fn(),
    closeInfo: vi.fn(),
    reprocessWithoutDuplicateFilter: vi.fn(),
    openMatchReview: vi.fn(),
  };
}

describe('handlePlannerResult', () => {
  let ui: ReturnType<typeof makeUi>;
  const setInitialMatchCount = vi.fn();
  const setError = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    ui = makeUi();
  });

  it('rejects a non-object result', () => {
    handlePlannerResult(null, ui, setInitialMatchCount, setError);
    expect(setError).toHaveBeenCalledWith('Invalid response format from AI');
  });

  it('surfaces an error result as a planner error', () => {
    handlePlannerResult({ error: 'boom' }, ui, setInitialMatchCount, setError);
    expect(ui.setError).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Transaction Processing Error',
        message: 'boom',
      }),
    );
  });

  it('offers re-run on a message result without matches', () => {
    handlePlannerResult(
      { message: 'All processed', matches: [] },
      ui,
      setInitialMatchCount,
      setError,
    );
    expect(ui.showInfo).toHaveBeenCalledWith(
      'No New Transactions',
      expect.stringContaining('All processed'),
      'info',
      'Match All Transactions',
      expect.any(Function),
    );
    // The action closes the dialog and reprocesses without the dedup filter
    const onAction = ui.showInfo.mock.calls[0][4] as () => void;
    onAction();
    expect(ui.closeInfo).toHaveBeenCalled();
    expect(ui.reprocessWithoutDuplicateFilter).toHaveBeenCalled();
  });

  it('opens match review when matches are present', () => {
    const matches = [{ flowId: 'flow-1', eventPos: 0 }];
    const transactions = [{ hash: 'h1' }];
    handlePlannerResult(
      { matches, transactions },
      ui,
      setInitialMatchCount,
      setError,
    );
    expect(setInitialMatchCount).toHaveBeenCalledWith(1);
    expect(ui.openMatchReview).toHaveBeenCalledWith(matches, transactions);
  });

  it('no-matches copy speaks flow events, not budget items (slice 3.3)', () => {
    handlePlannerResult(
      { matches: [], transactions: [], summary: { skippedHashes: 0 } },
      ui,
      setInitialMatchCount,
      setError,
    );
    expect(ui.showInfo).toHaveBeenCalledTimes(1);
    const [title, message, type] = ui.showInfo.mock.calls[0];
    expect(title).toBe('No Matches Found');
    expect(type).toBe('info');
    expect(message).toContain(
      "don't correspond to any of your scheduled flow events",
    );
    expect(message).not.toMatch(/budget items/i);
  });

  it('reports hash verification failure when hashes were skipped', () => {
    handlePlannerResult(
      { matches: [], transactions: [], summary: { skippedHashes: 3 } },
      ui,
      setInitialMatchCount,
      setError,
    );
    const [title, message, type] = ui.showInfo.mock.calls[0];
    expect(title).toBe('Hash Verification Failed');
    expect(type).toBe('warning');
    expect(message).toContain('3 hash value(s)');
  });
});

// --- buildFileTransactions ---

describe('buildFileTransactions', () => {
  it('maps parsed rows to account-named transactions in cents', () => {
    const result = buildFileTransactions(
      ['a.csv'],
      { 'a.csv': 'acct-1' },
      {
        'a.csv': [
          { date: '2026-07-01', description: 'NETFLIX', amount: -15.99 },
        ],
      },
      [{ id: 'acct-1', nm: 'Checking' }],
    );
    expect(result).toEqual([
      {
        accountName: 'Checking',
        date: '2026-07-01',
        description: 'NETFLIX',
        amount: -1599,
      },
    ]);
  });

  it('falls back to the file name when the account id is unknown', () => {
    const result = buildFileTransactions(
      ['b.csv'],
      {},
      { 'b.csv': [{ date: '2026-07-02', description: 'X', amount: 1 }] },
      [],
    );
    expect(result[0].accountName).toBe('b.csv');
  });
});

// --- useReconciliationHandlers (hook wiring over the Flow-named config) ---

function makeConfig(overrides: Record<string, unknown> = {}) {
  return {
    mode: 'auto-resolve' as const,
    transactionSource: 'file' as const,
    flows: [] as Flow[],
    budgetAccounts: [{ id: 'acct-1', nm: 'Checking' }],
    plannerFlowEvents: [] as FlowEvent[],
    linkedPlaidAccountIds: [] as string[],
    file: {
      fileNames: ['a.csv'],
      accountNames: { 'a.csv': 'acct-1' },
      transactionText: 'Date,Description,Amount\n2026-07-01,NETFLIX,-15.99',
      parsedTransactionsByFile: {
        'a.csv': [
          {
            date: '2026-07-01',
            description: 'NETFLIX',
            amount: -15.99,
            hash: 'hash-1',
          },
        ],
      },
      setError: vi.fn(),
    },
    ai: {
      processAIResponse: vi.fn(),
      processTransactionMatching: vi.fn(),
      startAnalysis: vi.fn(),
      generateAnalysisPrompt: vi.fn(),
      fetchPlaidTransactions: vi.fn(),
    },
    workflow: {
      goToPromptStep: vi.fn(),
      setError: vi.fn(),
      setValidationErrors: vi.fn(),
      setPlannerError: vi.fn(),
    },
    ...overrides,
  };
}

describe('useReconciliationHandlers', () => {
  beforeEach(() => vi.clearAllMocks());

  it('generatePrompt (auto-resolve) builds a Flow-worded planner prompt over the scheduledItemEvents wire key', async () => {
    const flowEvent = {
      item: { id: 'flow-1', txHsh: [{ h: 'existing-hash' }] },
      pos: 0,
      nm: 'Rent',
      amt: 150000,
      dueOn: '2026-07-01T12:00:00.000Z',
    } as unknown as FlowEvent;
    const config = makeConfig({ plannerFlowEvents: [flowEvent] });
    const { result } = renderHook(() => useReconciliationHandlers(config));

    await act(async () => {
      await result.current.generatePrompt();
    });

    expect(config.workflow.goToPromptStep).toHaveBeenCalledTimes(1);
    const prompt = config.workflow.goToPromptStep.mock.calls[0][0] as string;
    // Flow-worded prompt built from the planner flow events
    expect(prompt).toContain('scheduled budget flows');
    expect(prompt).toContain('SCHEDULED FLOWS');
    expect(prompt).toContain('Rent');
    // The wire id label rides through unchanged
    expect(prompt).toContain('flowId:flow-1');
  });

  it('processResponse (compare-budget) keeps only updates/removals for known flow ids', async () => {
    const config = makeConfig({
      mode: 'compare-budget' as const,
      flows: [{ id: '11111111-1111-4111-8111-111111111111' }] as Flow[],
    });
    const { result } = renderHook(() => useReconciliationHandlers(config));

    const aiResponse = JSON.stringify({
      newFlows: [],
      updates: [
        {
          flowId: '11111111-1111-4111-8111-111111111111',
          currentAmt: 1000,
          suggestedAmt: 2000,
          reason: 'drift',
        },
        {
          flowId: '22222222-2222-4222-8222-222222222222',
          currentAmt: 1000,
          suggestedAmt: 3000,
          reason: 'unknown flow — must be dropped',
        },
      ],
      removals: [
        {
          flowId: '22222222-2222-4222-8222-222222222222',
          reason: 'unknown flow — must be dropped',
        },
      ],
      summary: 'Found 2 budget updates.',
    });

    await act(async () => {
      await result.current.processResponse(aiResponse);
    });

    expect(result.current.compareBudgetAnalysis).not.toBeNull();
    expect(result.current.compareBudgetAnalysis!.updates).toHaveLength(1);
    expect(result.current.compareBudgetAnalysis!.updates[0].flowId).toBe(
      '11111111-1111-4111-8111-111111111111',
    );
    expect(result.current.compareBudgetAnalysis!.removals).toHaveLength(0);
  });

  it('processResponse surfaces validation errors without setting analysis', async () => {
    const config = makeConfig({ mode: 'compare-budget' as const });
    const { result } = renderHook(() => useReconciliationHandlers(config));

    await act(async () => {
      await result.current.processResponse(
        JSON.stringify({ updates: 'not-an-array' }),
      );
    });

    expect(config.workflow.setValidationErrors).toHaveBeenCalled();
    expect(result.current.compareBudgetAnalysis).toBeNull();
  });
});
