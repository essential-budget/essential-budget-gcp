import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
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
    expect(title).toBe('Matches Could Not Be Applied');
    expect(type).toBe('warning');
    expect(message).toContain('3 match(es)');
    // No copy-and-paste guidance: there is no prompt to regenerate.
    expect(message).not.toMatch(/prompt|AI/);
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
    budgetAccounts: [{ id: 'acct-1', nm: 'Checking' }],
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
      processTransactionMatching: vi.fn(),
      startAnalysis: vi.fn(),
      fetchPlaidTransactions: vi.fn(),
    },
    workflow: { setError: vi.fn() },
    ...overrides,
  };
}

describe('useReconciliationHandlers', () => {
  beforeEach(() => vi.clearAllMocks());

  it('auto-resolve on the file path runs the matcher over the uploaded file', async () => {
    const config = makeConfig();
    const { result } = renderHook(() => useReconciliationHandlers(config));

    await act(async () => {
      await result.current.runIntegratedAnalysis();
    });

    expect(config.ai.processTransactionMatching).toHaveBeenCalledTimes(1);
    expect(config.file.setError).toHaveBeenCalledWith('');
  });

  it('auto-resolve without a file asks for one instead of running', async () => {
    const config = makeConfig({
      file: {
        fileNames: [],
        accountNames: {},
        transactionText: '',
        parsedTransactionsByFile: {},
        setError: vi.fn(),
      },
    });
    const { result } = renderHook(() => useReconciliationHandlers(config));

    await act(async () => {
      await result.current.runIntegratedAnalysis();
    });

    expect(config.ai.processTransactionMatching).not.toHaveBeenCalled();
    expect(config.file.setError).toHaveBeenCalledWith(
      expect.stringContaining('Please upload a bank transaction file'),
    );
  });

  it('compare-budget on the file path sends the account-named file transactions', async () => {
    const config = makeConfig({ mode: 'compare-budget' as const });
    const { result } = renderHook(() => useReconciliationHandlers(config));

    await act(async () => {
      await result.current.runIntegratedAnalysis();
    });

    expect(config.ai.startAnalysis).toHaveBeenCalledWith([
      {
        accountName: 'Checking',
        date: '2026-07-01',
        description: 'NETFLIX',
        amount: -1599,
      },
    ]);
  });

  it('compare-budget on the bank path lets the server pull the transactions', async () => {
    const config = makeConfig({
      mode: 'compare-budget' as const,
      transactionSource: 'plaid' as const,
    });
    const { result } = renderHook(() => useReconciliationHandlers(config));

    await act(async () => {
      await result.current.runIntegratedAnalysis();
    });

    expect(config.ai.startAnalysis).toHaveBeenCalledWith();
  });
});
