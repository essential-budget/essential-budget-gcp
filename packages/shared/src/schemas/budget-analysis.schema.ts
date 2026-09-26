/**
 * Budget Analysis Schema
 *
 * AI-powered analysis of actual spending vs budget.
 * Compares recent bank transactions against budget flows to suggest:
 * - New recurring charges to add
 * - Amount changes on existing flows
 * - Flows that may no longer be active
 * - Charges seen only once, for the user to classify (deterministic Plaid
 *   path only; see AnalysisFirstOccurrenceSchema)
 */

import { z } from 'zod';

export const AnalysisFrequencySchema = z.enum([
  'weekly',
  'biweekly',
  'semi_monthly',
  'monthly',
  'quarterly',
  'annually',
]);

// Soft hint surfaced when a Plaid stream matches an existing flow via
// tolerance only (same account + amount within ±10%). The row is still
// surfaced as "new" — frontend may offer a "merge into existing?" affordance.
// See plan §3a, hierarchy rule 3. (`flowId` is the wire key for the flow id.)
export const AnalysisMergeCandidateSchema = z.object({
  flowId: z.string().uuid(),
  confidence: z.literal('tolerance'),
});

export const AnalysisNewFlowSchema = z.object({
  nm: z.string().min(1).max(50),
  bnk: z.string().max(100).optional(),
  act: z.string().min(1).max(50), // Account name
  cat: z.string().min(1).max(50).optional(), // Category name (matched against existing categories on the frontend)
  amt: z.number().int(), // Cents
  freq: AnalysisFrequencySchema,
  rng: z.boolean().optional(),
  typ: z.enum(['I', 'E']),
  pld: z.string().max(100).optional(), // Plaid stream ID
  reason: z.string().max(200),
  // Optional soft hint produced only by the deterministic Plaid path — the
  // AI doesn't emit this (it's stripped out by the .preprocess wrapper if it
  // ever does). See AnalysisMergeCandidateSchema above.
  mergeCandidate: AnalysisMergeCandidateSchema.optional(),
});

export const AnalysisUpdateSchema = z.object({
  flowId: z.string().uuid(),
  currentAmt: z.number().int(),
  suggestedAmt: z.number().int(),
  reason: z.string().max(200),
});

export const AnalysisRemovalSchema = z.object({
  flowId: z.string().uuid(),
  reason: z.string().max(200),
});

/**
 * The most first occurrences one response carries. Above it the list keeps
 * the newest and sets `firstOccurrencesTruncated`.
 */
export const MAX_FIRST_OCCURRENCES = 100;

/**
 * The window the first-occurrence list describes, in days. The backend states
 * it in each candidate's `reason` and the mobile section states it in its
 * note, so both read this one value.
 */
export const FIRST_OCCURRENCE_WINDOW_DAYS = 90;

/**
 * A bank transaction seen exactly once in the analysis window (R004): a
 * one-off, or the first charge of something that will recur. The analysis
 * cannot tell which, so there is deliberately NO `freq` field: absent means
 * unknown, and the user picks how often (if at all) before it becomes a flow.
 * A `freq` sent anyway is stripped by the parse, never passed through.
 */
export const AnalysisFirstOccurrenceSchema = z.object({
  txId: z.string().min(1).max(100), // Plaid transaction id (dedupe key)
  nm: z.string().min(1).max(50), // Suggested flow name
  // Match text: appears inside the stored bank description, so a flow saved
  // with it as `bnk` is matched to this payment on the next analysis.
  bnk: z.string().max(100).optional(),
  act: z.string().min(1).max(50), // Account name
  cat: z.string().min(1).max(50).optional(), // Category name
  amt: z.number().int().positive(), // Cents, absolute; direction is `typ`
  typ: z.enum(['I', 'E']),
  date: z.iso.date(), // YYYY-MM-DD, the transaction date
  reason: z.string().max(200),
});

/**
 * The fields every analysis path can produce, the AI path included. The AI
 * schema is built on this, NOT on the full response, so a model can never
 * inject first occurrences: unknown keys are stripped by the parse.
 */
export const BudgetAnalysisCoreSchema = z.object({
  newFlows: z.array(AnalysisNewFlowSchema),
  updates: z.array(AnalysisUpdateSchema),
  removals: z.array(AnalysisRemovalSchema),
  summary: z.string().max(300),
});

export const BudgetAnalysisResponseSchema = BudgetAnalysisCoreSchema.extend({
  // Deterministic Plaid path only; omitted by the file and AI paths and by
  // hash-only and no-data envelopes.
  firstOccurrences: z
    .array(AnalysisFirstOccurrenceSchema)
    .max(MAX_FIRST_OCCURRENCES)
    .optional(),
  // True when more than MAX_FIRST_OCCURRENCES qualified and the oldest were
  // left out.
  firstOccurrencesTruncated: z.boolean().optional(),
});

// Recursively strip `null` values from objects/arrays. LLMs (notably Gemini) often emit
// `null` for fields where they have no value rather than omitting the key, which trips
// up `.optional()` string fields that require either a string or absence. Stripping nulls
// before validation lets the strict schema accept these responses without loosening it.
function stripNulls(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripNulls);
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v === null) continue;
      out[k] = stripNulls(v);
    }
    return out;
  }
  return value;
}

export const BudgetAnalysisAIResponseSchema = z.preprocess(
  stripNulls,
  BudgetAnalysisCoreSchema,
);

export type AnalysisFrequency = z.infer<typeof AnalysisFrequencySchema>;
export type AnalysisMergeCandidate = z.infer<
  typeof AnalysisMergeCandidateSchema
>;
export type AnalysisNewFlow = z.infer<typeof AnalysisNewFlowSchema>;
export type AnalysisUpdate = z.infer<typeof AnalysisUpdateSchema>;
export type AnalysisRemoval = z.infer<typeof AnalysisRemovalSchema>;
export type AnalysisFirstOccurrence = z.infer<
  typeof AnalysisFirstOccurrenceSchema
>;
export type BudgetAnalysisResponse = z.infer<
  typeof BudgetAnalysisResponseSchema
>;
