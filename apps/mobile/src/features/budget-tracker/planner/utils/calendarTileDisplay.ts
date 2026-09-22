/** Amount and strikethrough the calendar tile shows for one event. */
export function calendarTileAmount(event: {
  amt: number;
  remAmt: number;
  txTotal?: number;
}): { amount: number; strikeAmount: boolean } {
  const strikeAmount = (event.txTotal ?? 0) > 0 && event.remAmt === 0;
  return {
    amount: strikeAmount ? Math.abs(event.amt) : Math.abs(event.remAmt),
    strikeAmount,
  };
}

/**
 * True when the cached tile would show the wrong amount or the wrong
 * strikethrough. A covered bill keeps the planned amount, so the number
 * alone does not change when the tile gains a strikethrough.
 */
export function calendarTileAmountStale(
  cached: { amount: number; strikeAmount?: boolean },
  event: { amt: number; remAmt: number; txTotal?: number },
): boolean {
  const next = calendarTileAmount(event);
  return (
    cached.amount !== next.amount ||
    Boolean(cached.strikeAmount) !== next.strikeAmount
  );
}
