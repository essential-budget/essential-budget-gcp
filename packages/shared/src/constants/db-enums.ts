/**
 * Database smallint enum mappings
 *
 * Bidirectional mappings between string labels and smallint DB values.
 * Used at the repository boundary to convert between app-facing strings and DB integers.
 */

// --- AI Usage Type ---

export const AI_USAGE_TYPE = {
  text: 1,
  image: 2,
  vision: 3,
} as const;

export type AIUsageTypeLabel = keyof typeof AI_USAGE_TYPE;
export type AIUsageTypeId = (typeof AI_USAGE_TYPE)[AIUsageTypeLabel];

export const AI_USAGE_TYPE_BY_ID = Object.fromEntries(
  Object.entries(AI_USAGE_TYPE).map(([k, v]) => [v, k]),
) as Record<AIUsageTypeId, AIUsageTypeLabel>;

// --- AI Billing Source ---

export const AI_BILLING_SOURCE = {
  premium: 1,
  credits: 2,
  free: 3,
} as const;

export type AIBillingSourceLabel = keyof typeof AI_BILLING_SOURCE;
export type AIBillingSourceId =
  (typeof AI_BILLING_SOURCE)[AIBillingSourceLabel];

export const AI_BILLING_SOURCE_BY_ID = Object.fromEntries(
  Object.entries(AI_BILLING_SOURCE).map(([k, v]) => [v, k]),
) as Record<AIBillingSourceId, AIBillingSourceLabel>;

// --- AI Reasoning Level ---

export const AI_REASONING_LEVEL = {
  minimal: 1,
  low: 2,
  medium: 3,
  high: 4,
} as const;

export type AIReasoningLevelLabel = keyof typeof AI_REASONING_LEVEL;
export type AIReasoningLevelId =
  (typeof AI_REASONING_LEVEL)[AIReasoningLevelLabel];

export const AI_REASONING_LEVEL_BY_ID = Object.fromEntries(
  Object.entries(AI_REASONING_LEVEL).map(([k, v]) => [v, k]),
) as Record<AIReasoningLevelId, AIReasoningLevelLabel>;
