/**
 * AI credits: the ONLY user-facing unit for the monthly AI allowance
 * (v2 pricing D7, owner 2026-08-08).
 *
 * 1 credit = 1 cent of internal AI accounting. Storage, budget checks, and
 * all math stay integer-ish cents (fractions of a cent occur because model
 * pricing is per-million tokens); the credit view exists purely at the
 * presentation boundary. No user-facing AI surface may show dollar amounts
 * or token counts - meters, tooltips, and blocked messages all speak
 * credits.
 *
 * One definition serves both sides:
 * - backend derives `MONTHLY_AI_BUDGET_CENTS` from these constants
 *   (`ai-pricing.config.ts`), so the internal accounting limit can never
 *   drift from the advertised allowance, and adds the credit view to the
 *   allowance responses (user bootstrap, `/api/generate/quota`,
 *   `/api/ai-usage/*`);
 * - mobile maps SSE-refreshed cent state through the same function at the
 *   display boundary (`CreditsDisplay`), mirroring the NumberUtils rule for
 *   money: convert only where the user reads it.
 */

/** Internal cents per user-facing AI credit (D7: 1 credit = 1 cent). */
export const CENTS_PER_AI_CREDIT = 1;

/** Monthly AI allowance in credits (Premium; the only advertised number). */
export const AI_CREDITS_MONTHLY = 500;

/**
 * The purchasable AI credit pack (v2 pricing D8): a one-time $6.99 Paddle
 * purchase granting 500 credits as a PERSISTENT rollover balance. Monthly
 * credits spend first; the purchased balance is drawn only when the monthly
 * allowance is exhausted and never expires. Multiple packs accumulate.
 * Paddle product name: "500 AI Credits"; in-app button: "Add 500 AI Credits".
 */
export const AI_CREDITS_PACK_CREDITS = 500;

/** Display price of the pack in USD (the Paddle price is the authority). */
export const AI_CREDITS_PACK_PRICE_USD = 6.99;

/** The in-app purchase button label (owner-locked wording, 2026-08-08). */
export const ADD_AI_CREDITS_LABEL = `Add ${AI_CREDITS_PACK_CREDITS} AI Credits`;

/**
 * Estimated AI credits one Sync build spends when new receipts reach the
 * model (receipt-based budgeting v2, slice S7; sized from the benchmark
 * matrix estimate for the then pro-tier `receipt-budget-build` call; the call
 * routes to gemini-3.8-flash since 2026-09-17 and the bound is kept). One
 * definition serves the backend's pre-spend gate
 * (`RECEIPT_SYNC_EST_COST_CENTS` derives from it) and the review flow's
 * cost disclosure BEFORE the user confirms a model-calling sync. A repeat
 * sync with nothing new is served from the residue-hash cache and costs 0
 * credits (E8).
 */
export const RECEIPT_SYNC_EST_CREDITS = 15;

/**
 * The sync trigger's out-of-credits 429 message. Shared so the mobile sync
 * flow matches the backend byte-for-byte (it routes this refusal to the
 * "Add 500 AI Credits" purchase surface instead of a plain error toast,
 * D8) - a hardcoded copy on either side is the string-drift bug class the
 * scan-cap constants exist to prevent.
 */
export const RECEIPT_SYNC_CREDITS_MESSAGE =
  'Out of AI credits. Add more credits to sync your budget, or wait for your next billing cycle.';

/** The user-facing credit view of an allowance window. */
export interface AiCreditsView {
  /** Whole credits consumed this window (never exceeds the limit). */
  creditsUsed: number;
  /** The window's allowance in whole credits. */
  creditsLimit: number;
  /** Whole credits still available (exact complement of used). */
  creditsRemaining: number;
}

/**
 * Map internal cent accounting to the user-facing credit view.
 *
 * Drift-free by construction: spend rounds UP to whole credits (a fraction
 * of a cent consumed is a credit no longer fully available) and is clamped
 * to [0, limit]; remaining is the exact complement, so
 * `creditsUsed + creditsRemaining === creditsLimit` always holds - the
 * meter can never show 500 used and 1 left, or 499 used and 2 left.
 */
export function aiCreditsFromCents(
  usedCents: number,
  limitCents: number,
): AiCreditsView {
  const creditsLimit = Math.max(
    0,
    Math.round(limitCents / CENTS_PER_AI_CREDIT),
  );
  const creditsUsed = Math.min(
    creditsLimit,
    Math.max(0, Math.ceil(usedCents / CENTS_PER_AI_CREDIT)),
  );
  return {
    creditsUsed,
    creditsLimit,
    creditsRemaining: creditsLimit - creditsUsed,
  };
}

/**
 * The combined credits meter: ONE bar spanning the monthly allowance plus the
 * purchased (extra) segment, with a divider at the monthly boundary (owner
 * decision D-P5b, 2026-08-08). Monthly credits spend first, so the fill
 * crosses the divider only after the allowance is exhausted.
 */
export interface AiCreditsMeter {
  /** The monthly allowance view (spends first). */
  monthly: AiCreditsView;
  /**
   * The purchased segment: draws recorded this window plus the remaining
   * balance. Rolls over across windows (never expires), so the segment
   * shrinks to the remaining balance when a new window opens.
   */
  extra: AiCreditsView;
  /** Whole credits the whole bar spans (monthly limit + extra total). */
  creditsTotal: number;
  /** Whole credits consumed across both segments this window. */
  creditsUsed: number;
  /** Whole credits still spendable (monthly headroom + purchased balance). */
  creditsRemaining: number;
  /** Bar fill fraction in [0, 1] across the combined bar. */
  fillFraction: number;
  /**
   * Divider position in (0, 1]: the monthly-allowance boundary. 1 when there
   * is no extra segment (no divider to render).
   */
  dividerFraction: number;
}

/**
 * Map internal cent accounting to the combined meter.
 *
 * Same drift-free rules as {@link aiCreditsFromCents} applied per segment:
 * spend rounds UP (a touched credit is no longer fully available), remaining
 * is the exact complement within each segment, and
 * `creditsUsed + creditsRemaining === creditsTotal` always holds.
 *
 * @param monthlyUsedCents monthly-attributed window spend (draws excluded)
 * @param monthlyLimitCents the monthly allowance
 * @param drawnWindowCents purchased cents drawn this window
 * @param balanceCents purchased cents still available
 */
export function aiCreditsMeterFromCents(
  monthlyUsedCents: number,
  monthlyLimitCents: number,
  drawnWindowCents: number,
  balanceCents: number,
): AiCreditsMeter {
  const monthly = aiCreditsFromCents(monthlyUsedCents, monthlyLimitCents);
  // The extra segment spans what was drawn this window plus what remains.
  const extra = aiCreditsFromCents(
    drawnWindowCents,
    Math.max(0, drawnWindowCents) + Math.max(0, balanceCents),
  );
  const creditsTotal = monthly.creditsLimit + extra.creditsLimit;
  const creditsUsed = monthly.creditsUsed + extra.creditsUsed;
  return {
    monthly,
    extra,
    creditsTotal,
    creditsUsed,
    creditsRemaining: creditsTotal - creditsUsed,
    fillFraction: creditsTotal > 0 ? creditsUsed / creditsTotal : 0,
    dividerFraction:
      creditsTotal > 0 && extra.creditsLimit > 0
        ? monthly.creditsLimit / creditsTotal
        : 1,
  };
}
