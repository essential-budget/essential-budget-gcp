/**
 * Compare Budget telemetry: each record is a structured log line that log
 * scraping parses, so the prefix, event name and payload are the contract.
 *
 * Every recorder is exercised here, not only the one a change touched: bun's
 * line coverage reports a module as entirely unrun (DA:0 on every line) when
 * some of its functions sharing a top-level binding are never called, even
 * though the called one ran. Calling all three keeps the report truthful.
 */
import { describe, it, expect, spyOn } from 'bun:test';
import {
  recordCompareBudgetInvocation,
  recordAutoResolveInvocation,
  recordReceiptMatchEvent,
} from '../compare-budget.telemetry';

function captureLog(record: () => void): [string, string, unknown] {
  const logSpy = spyOn(console, 'log').mockImplementation(() => {});
  try {
    record();
    expect(logSpy).toHaveBeenCalledTimes(1);
    const [prefix, event, json] = logSpy.mock.calls[0] as [
      string,
      string,
      string,
    ];
    return [prefix, event, JSON.parse(json)];
  } finally {
    logSpy.mockRestore();
  }
}

describe('compare budget telemetry records', () => {
  it('logs the invocation payload, first-occurrence count included, as one JSON line', () => {
    const payload = {
      source: 'plaid' as const,
      path: 'plaid-deterministic' as const,
      hasResults: true,
      findingCounts: { new: 1, update: 0, removal: 2, firstOccurrence: 3 },
      correlationId: 'corr-1',
    };
    expect(captureLog(() => recordCompareBudgetInvocation(payload))).toEqual([
      '[compare_budget.telemetry]',
      'invocation',
      payload,
    ]);
  });

  it('auto-resolve and receipt-match records use the same prefix and their own event', () => {
    const autoResolve = {
      source: 'receipt' as const,
      path: 'deterministic' as const,
      matchCount: 2,
      correlationId: 'corr-2',
    };
    expect(captureLog(() => recordAutoResolveInvocation(autoResolve))).toEqual([
      '[compare_budget.telemetry]',
      'auto_resolve_invocation',
      autoResolve,
    ]);
    const receipt = { event: 'no_match' as const, stage: 'matcher' as const };
    expect(captureLog(() => recordReceiptMatchEvent(receipt))).toEqual([
      '[compare_budget.telemetry]',
      'receipt_match',
      receipt,
    ]);
  });
});
