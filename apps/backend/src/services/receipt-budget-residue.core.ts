/**
 * Residue computation + build-input hashing for the AI Sync engine
 * (receipt-based budgeting v2, slice S3; decision E8). Pure and DB-free:
 * fixture-testable with no repository or AI graph.
 *
 * E8 makes sync cost proportional to NEW information. The residue is what is
 * genuinely new: merchants and products no durable rule covers yet. Only the
 * residue reaches the model (slice S4); everything else is already answered
 * by a rule written from an earlier user or AI decision.
 *
 * Coverage model (one rule store per concern, no duplication):
 * - A MERCHANT is covered by a kind-'M' `receipt_sync_rules` row - either a
 *   routing verdict (flow set) or a skip verdict (flow NULL: one-off, or a
 *   mixed basket whose products route individually). Merchant keys on BOTH
 *   sides (the `ReportFacts` grouping key consumed here and the rule key the
 *   hooks store) derive through the ONE `merchantRuleKey` in
 *   `receipt-merchant-key.ts`, so a rule always covers the residue row the
 *   same receipts produce.
 * - A PRODUCT is covered by a `product_budget_mappings` row (the canonical
 *   product->flow store posting already reads) OR a kind-'P' skip rule.
 *
 * Residue composition (mirrors the S2 benchmark's mixed-basket case - ONE
 * pass, not two):
 * - Residue merchants: every merchant with receipts and no merchant rule.
 *   Receipts whose merchant key is empty can never carry a durable rule, so
 *   they are excluded from merchant residue (their significant products can
 *   still surface as residue products).
 * - Residue products: uncovered products seen at any merchant WITHOUT a
 *   routing rule (unruled or skip-ruled), so a mixed basket can be split in
 *   the same build that skips its merchant. To keep the prompt proportional,
 *   a product must also be budget-significant (bought at least
 *   RECEIPT_RESIDUE_PRODUCT_MIN_OCCURRENCES times, or
 *   RECEIPT_RESIDUE_PRODUCT_MIN_CENTS+ of observed spend); everything below
 *   both floors stays covered by its merchant's verdict.
 * Both lists rank by observed spend (then key) and are capped
 * (RECEIPT_RESIDUE_MAX_*): what is cut is the least significant and simply
 * re-enters a later sync once rules cover the current batch.
 *
 * The hash (`hashReceiptBudgetBuildInput`) fingerprints the COMPLETE build
 * input - the user's chart, existing flows, and both residue lists - via
 * recursively key-sorted canonical JSON -> sha256. Identical hash means the
 * model would see an identical prompt AND the validator would resolve against
 * identical ids, so a cached validated result is exact, and a repeat sync
 * with nothing new costs 0 credits (E8).
 */

import { createHash } from 'node:crypto';
import {
  RECEIPT_RESIDUE_PRODUCT_MIN_OCCURRENCES,
  RECEIPT_RESIDUE_PRODUCT_MIN_CENTS,
  RECEIPT_RESIDUE_MAX_MERCHANTS,
  RECEIPT_RESIDUE_MAX_PRODUCTS,
  RECEIPT_RESIDUE_SAMPLE_PRODUCTS,
  RECEIPT_RESIDUE_SEEN_AT,
} from '@my-eb-app/shared/schemas/budget-tracker';
import type { ReportFacts } from './receipt-reports.compute';
import type {
  BuildResidueMerchant,
  BuildResidueProduct,
  ReceiptBudgetBuildInput,
} from './receipt-budget-build.core';

// --- rule input -------------------------------------------------------------

/** One durable sync verdict, as the repository reads it (DB-free shape). */
export interface SyncRuleLite {
  /** 'M' merchant | 'P' product (kind-P rows are skip verdicts only). */
  kind: 'M' | 'P';
  /** merchant_normalized (kind 'M') or product_canonical (kind 'P'). */
  key: string;
  /** Routing target; null = skip ("do not budget"). */
  flowId: string | null;
  /** 'M' user decision | 'A' accepted AI placement (write-time precedence:
   * the repository never lets 'A' overwrite 'M'). */
  source: 'M' | 'A';
}

export interface ResidueComputation {
  merchants: BuildResidueMerchant[];
  products: BuildResidueProduct[];
}

// --- internals --------------------------------------------------------------

/** Median gap in days between consecutive DISTINCT dates; null with < 2. */
function typicalGapDays(dates: string[]): number | null {
  const distinct = [...new Set(dates)].sort();
  if (distinct.length < 2) return null;
  const gaps: number[] = [];
  for (let i = 1; i < distinct.length; i++) {
    gaps.push(
      Math.round(
        (Date.parse(`${distinct[i]}T12:00:00Z`) -
          Date.parse(`${distinct[i - 1]}T12:00:00Z`)) /
          86_400_000,
      ),
    );
  }
  gaps.sort((a, b) => a - b);
  const mid = Math.floor(gaps.length / 2);
  const median =
    gaps.length % 2 === 0 ? (gaps[mid - 1] + gaps[mid]) / 2 : gaps[mid];
  // Distinct calendar dates are >= 1 day apart; round a .5 median up.
  return Math.max(1, Math.round(median));
}

/** Top values by frequency (ties: first seen), capped. */
function topByCount(counts: Map<string, number>, cap: number): string[] {
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, cap)
    .map(([value]) => value);
}

interface MerchantAgg {
  key: string;
  displayCounts: Map<string, number>;
  dates: string[];
  totalCents: number;
  receiptCount: number;
  productCounts: Map<string, number>;
}

interface ProductAgg {
  key: string;
  nameCounts: Map<string, number>;
  dates: string[];
  totalCents: number;
  occurrenceCount: number;
  seenAtCounts: Map<string, number>;
  /** True when any occurrence is at a merchant with no ROUTING rule. */
  atUnroutedMerchant: boolean;
}

// --- the computation --------------------------------------------------------

/**
 * Compute the residue: merchants and products no rule covers, with the
 * spacing/spend evidence the S4 prompt needs.
 *
 * @param facts        the budget's eligible receipt facts (single-currency,
 *                     the same `ReportFacts` every report sees)
 * @param rules        the budget's `receipt_sync_rules` rows
 * @param mappedProducts product canonicals covered by `product_budget_mappings`
 */
export function computeResidue(
  facts: ReportFacts,
  rules: readonly SyncRuleLite[],
  mappedProducts: ReadonlySet<string>,
): ResidueComputation {
  const merchantRules = new Map<string, SyncRuleLite>();
  const productSkips = new Set<string>();
  for (const rule of rules) {
    if (rule.kind === 'M') merchantRules.set(rule.key, rule);
    else productSkips.add(rule.key);
  }

  // A merchant with a ROUTING rule covers its receipts wholesale; unruled and
  // skip-ruled merchants leave their products open to individual routing.
  const merchantRouted = (key: string): boolean =>
    merchantRules.get(key)?.flowId != null;

  const merchantsByKey = new Map<string, MerchantAgg>();
  const receiptById = new Map(facts.receipts.map((r) => [r.id, r]));
  for (const receipt of facts.receipts) {
    const key = receipt.merchant;
    if (key === '' || merchantRules.has(key)) continue;
    let agg = merchantsByKey.get(key);
    if (!agg) {
      agg = {
        key,
        displayCounts: new Map(),
        dates: [],
        totalCents: 0,
        receiptCount: 0,
        productCounts: new Map(),
      };
      merchantsByKey.set(key, agg);
    }
    agg.receiptCount += 1;
    agg.totalCents += receipt.totalCents;
    agg.dates.push(receipt.date);
    const display = receipt.merchantDisplay.trim() || key;
    agg.displayCounts.set(display, (agg.displayCounts.get(display) ?? 0) + 1);
  }

  const productsByKey = new Map<string, ProductAgg>();
  for (const line of facts.lines) {
    if (line.isDiscount) continue;
    const receipt = receiptById.get(line.rcptId);
    if (!receipt) continue;

    // Sample products for the line's (residue) merchant, mapped or not: the
    // model judges a merchant by what it sells.
    const merchantAgg = merchantsByKey.get(receipt.merchant);
    const displayName = (line.name ?? line.prod ?? '').trim();
    if (merchantAgg && displayName !== '') {
      merchantAgg.productCounts.set(
        displayName,
        (merchantAgg.productCounts.get(displayName) ?? 0) + 1,
      );
    }

    if (line.prod == null) continue;
    if (mappedProducts.has(line.prod) || productSkips.has(line.prod)) continue;
    let agg = productsByKey.get(line.prod);
    if (!agg) {
      agg = {
        key: line.prod,
        nameCounts: new Map(),
        dates: [],
        totalCents: 0,
        occurrenceCount: 0,
        seenAtCounts: new Map(),
        atUnroutedMerchant: false,
      };
      productsByKey.set(line.prod, agg);
    }
    agg.occurrenceCount += 1;
    agg.totalCents += line.totalCents;
    agg.dates.push(receipt.date);
    if (displayName !== '') {
      agg.nameCounts.set(
        displayName,
        (agg.nameCounts.get(displayName) ?? 0) + 1,
      );
    }
    const merchantDisplay = receipt.merchantDisplay.trim();
    if (merchantDisplay !== '') {
      agg.seenAtCounts.set(
        merchantDisplay,
        (agg.seenAtCounts.get(merchantDisplay) ?? 0) + 1,
      );
    }
    if (!merchantRouted(receipt.merchant)) agg.atUnroutedMerchant = true;
  }

  const bySpendThenKey = <T extends { totalCents: number; key: string }>(
    a: T,
    b: T,
  ) => b.totalCents - a.totalCents || (a.key < b.key ? -1 : 1);

  const merchants: BuildResidueMerchant[] = [...merchantsByKey.values()]
    .sort(bySpendThenKey)
    .slice(0, RECEIPT_RESIDUE_MAX_MERCHANTS)
    .map((agg) => {
      const dates = [...agg.dates].sort();
      return {
        merchant: agg.key,
        nm: topByCount(agg.displayCounts, 1)[0] ?? agg.key,
        receiptCount: agg.receiptCount,
        firstDate: dates[0],
        lastDate: dates[dates.length - 1],
        typicalGapDays: typicalGapDays(dates),
        totalCents: agg.totalCents,
        sampleProducts: topByCount(
          agg.productCounts,
          RECEIPT_RESIDUE_SAMPLE_PRODUCTS,
        ),
      };
    });

  const products: BuildResidueProduct[] = [...productsByKey.values()]
    .filter(
      (agg) =>
        agg.atUnroutedMerchant &&
        (agg.occurrenceCount >= RECEIPT_RESIDUE_PRODUCT_MIN_OCCURRENCES ||
          agg.totalCents >= RECEIPT_RESIDUE_PRODUCT_MIN_CENTS),
    )
    .sort(bySpendThenKey)
    .slice(0, RECEIPT_RESIDUE_MAX_PRODUCTS)
    .map((agg) => {
      const dates = [...agg.dates].sort();
      return {
        product: agg.key,
        nm: topByCount(agg.nameCounts, 1)[0] ?? agg.key,
        occurrenceCount: agg.occurrenceCount,
        firstDate: dates[0],
        lastDate: dates[dates.length - 1],
        typicalGapDays: typicalGapDays(dates),
        totalCents: agg.totalCents,
        seenAt: topByCount(agg.seenAtCounts, RECEIPT_RESIDUE_SEEN_AT),
      };
    });

  return { merchants, products };
}

// --- hashing ----------------------------------------------------------------

/** JSON.stringify with every object's keys sorted, recursively, so two
 * structurally equal inputs serialize identically regardless of construction
 * order. Arrays keep their order (order IS meaning: prompt list numbering). */
function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(canonicalJson).join(',')}]`;
  }
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`);
    return `{${entries.join(',')}}`;
  }
  return JSON.stringify(value);
}

/**
 * The residue-set cache key (E8): sha256 hex over the canonical JSON of the
 * COMPLETE build input. Any change a build could observe - a chart edit, a
 * flow rename, new residue evidence - changes the hash; a repeat sync with
 * nothing new reproduces it exactly and hits the cache.
 */
export function hashReceiptBudgetBuildInput(
  input: ReceiptBudgetBuildInput,
): string {
  return createHash('sha256').update(canonicalJson(input)).digest('hex');
}
