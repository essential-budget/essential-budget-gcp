import { describe, expect, it } from 'vitest';
import type { FlowEvent } from '../types/budget-tracker';
import { projectedRunningAmount } from './FlowEventCalculator';

function event(
  amt: number,
  remAmt: number,
  txs: Array<{ amount: number; def?: true }>,
): FlowEvent {
  return {
    amt,
    remAmt,
    change: { txs },
  } as FlowEvent;
}

describe('projectedRunningAmount', () => {
  it('keeps a deferred receipt in the running balance', () => {
    expect(projectedRunningAmount(event(-10000, -10000, []))).toBe(-10000);
    expect(
      projectedRunningAmount(
        event(-10000, -6000, [{ amount: -4000, def: true }]),
      ),
    ).toBe(-10000);
    expect(
      projectedRunningAmount(event(-10000, 0, [{ amount: -12000, def: true }])),
    ).toBe(-12000);
    expect(
      projectedRunningAmount(
        event(-10000, -3000, [{ amount: -4000 }, { amount: -3000, def: true }]),
      ),
    ).toBe(-6000);
    expect(projectedRunningAmount(event(-10000, 0, [{ amount: -10000 }]))).toBe(
      0,
    );
  });
});
