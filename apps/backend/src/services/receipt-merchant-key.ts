/**
 * THE single derivation of a receipt's merchant identity from its
 * `(merchant_normalized, merchant_raw)` column pair - the E8 byte-identity
 * contract (receipt-based budgeting v2).
 *
 * One expression, three consumers that must never drift apart:
 *
 * - the `ReportFacts` grouping key every report AND the sync residue consume
 *   (`receipt-reports.service.ts` row mapping);
 * - the shopping facts grouping key (`receipt-facts.ts` row mapping);
 * - the `receipt_sync_rules` kind-'M' key every rule-write hook stores
 *   (`receipt-sync-rule-hooks.ts`).
 *
 * A stored rule covers a merchant ONLY while the rule key is byte-identical
 * to the key the facts side derives. If the two sides ever diverged (say the
 * facts mapping started lowercasing the raw fallback), every stored rule
 * would silently stop covering its merchant: no error anywhere, the residue
 * re-inflates, and repeat syncs re-pay for AI calls the user already
 * answered. That failure mode is why the expression lives here ONCE and both
 * sides import it - never re-inline the fallback in a row mapping or a hook.
 * `receipt-merchant-key.test.ts` pins the contract through the live row
 * mappings.
 *
 * This module is a dependency-free leaf so anything may import it without
 * creating a cycle (the residue core, the reports service, shopping facts,
 * and the hooks all sit downstream).
 */

/**
 * The merchant rule/grouping key: collapse normalized-then-raw, trim.
 * '' = the receipt carries no merchant and can never hold a durable rule.
 */
export function merchantRuleKey(
  normalized: string | null | undefined,
  raw: string | null | undefined,
): string {
  return (normalized ?? raw ?? '').trim();
}

/**
 * The human-facing merchant name: prefer the raw printed name, fall back to
 * the normalized key, trim. Returns '' when the receipt carries no merchant;
 * callers own their empty-state fallback (e.g. `|| 'Unknown store'`).
 */
export function merchantDisplayName(
  raw: string | null | undefined,
  normalized: string | null | undefined,
): string {
  return (raw ?? normalized ?? '').trim();
}
