import { describe, expect, it } from 'vitest';
import {
  calendarTileAmount,
  calendarTileAmountStale,
} from './calendarTileDisplay';

describe('calendarTileAmount', () => {
  it('shows the remainder while the bill is still open', () => {
    expect(
      calendarTileAmount({ amt: 10000, remAmt: 10000, txTotal: 0 }),
    ).toEqual({ amount: 10000, strikeAmount: false });
  });

  it('strikes the planned amount once transactions cover the bill', () => {
    expect(
      calendarTileAmount({ amt: 10000, remAmt: 0, txTotal: 10000 }),
    ).toEqual({ amount: 10000, strikeAmount: true });
  });

  it('rebuilds when coverage adds a strikethrough without changing the number', () => {
    const cached = calendarTileAmount({
      amt: 10000,
      remAmt: 10000,
      txTotal: 0,
    });
    expect(
      calendarTileAmountStale(cached, {
        amt: 10000,
        remAmt: 0,
        txTotal: 10000,
      }),
    ).toBe(true);
  });

  it('keeps the cached tile when the displayed amount and strikethrough match', () => {
    const cached = calendarTileAmount({ amt: 4000, remAmt: 4000, txTotal: 0 });
    expect(
      calendarTileAmountStale(cached, { amt: 4000, remAmt: 4000, txTotal: 0 }),
    ).toBe(false);
  });
});
