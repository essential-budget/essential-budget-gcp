import { z } from 'zod';

/**
 * AI Transaction Matching Schema
 *
 * Minimal schema for AI transaction matching. Only includes fields actually used by the UI.
 * Extra fields returned by AI are ignored via .passthrough().
 *
 * The app looks up transaction details by hash from the original parsed data,
 * so we don't need the AI to return date/description/amount.
 *
 * Structure (the `flowId` key is the wire contract for the parent Flow's id;
 * renamed from the legacy `itmId` in slice 5.1):
 * [
 *   {
 *     actId: "account-uuid",
 *     events: [
 *       { flowId: "flow-uuid", pos: 0, rng: false, matches: [{ hash: "..." }] }
 *     ]
 *   }
 * ]
 */

// ============================================================================
// RAW SCHEMA (for JSON Schema generation - no transforms)
// ============================================================================
// This schema is used by z.toJSONSchema() for AI structured outputs.
// It has NO transforms or passthrough, so it generates proper JSON Schema.

/**
 * Raw transaction match - hash string (64 hex chars)
 */
const rawTransactionMatchSchema = z.object({
  hash: z
    .string()
    .min(1)
    .describe('Truncated SHA-256 hash of the transaction (16 hex characters)'),
});

/**
 * Raw flow event match - clean types for JSON Schema
 * NOTE: pos has explicit max to avoid Gemini "too many states" error from MAX_SAFE_INTEGER
 */
const rawFlowEventMatchSchema = z.object({
  flowId: z.string().min(1).describe('UUID of the scheduled flow'),
  pos: z
    .number()
    .int()
    .min(0)
    .max(10000)
    .describe('Event position (0-based index)'),
  rng: z
    .boolean()
    .describe(
      'Whether this flow is due over a date range (accumulates transactions across its period)',
    ),
  matches: z
    .array(rawTransactionMatchSchema)
    .min(1)
    .describe('Matched transactions'),
});

/**
 * Raw account with events - clean types for JSON Schema
 */
const rawAccountEventsSchema = z.object({
  actId: z.string().min(1).describe('UUID of the account'),
  events: z
    .array(rawFlowEventMatchSchema)
    .describe('Matched events for this account'),
});

/**
 * Raw response schema for JSON Schema generation.
 * Use this with z.toJSONSchema() for AI structured outputs.
 */
export const aiTransactionMatchingRawSchema = z.array(rawAccountEventsSchema);

// ============================================================================
// VALIDATION SCHEMA (for parsing AI responses - with transforms)
// ============================================================================
// This schema is used for validating and normalizing AI responses.
// It has transforms to handle edge cases like null booleans, string numbers, etc.

/**
 * Required string with trimming
 */
const requiredString = z
  .string()
  .transform((val) => val.trim())
  .pipe(z.string().min(1));

/**
 * Helper for boolean fields that AI may return as null.
 * Accepts null during validation but normalizes to false.
 */
const nullableBoolean = z
  .union([z.boolean(), z.null()])
  .optional()
  .transform((val) => val ?? false);

/**
 * Integer that coerces strings
 * NOTE: explicit max to avoid Gemini "too many states" error from MAX_SAFE_INTEGER
 */
const coercedInt = z
  .union([z.number(), z.string()])
  .transform((val) => (typeof val === 'string' ? parseInt(val, 10) : val))
  .pipe(z.number().int().min(0).max(10000));

/**
 * Individual transaction match - only hash is needed
 * The app looks up date/description/amount from original parsed data
 */
const aiTransactionMatchSchema = z
  .object({
    hash: requiredString, // Transaction hash - used to look up original data
  })
  .passthrough(); // Ignore extra fields AI might include (date, description, amount)

/**
 * Matched flow event - accepts any matches array for initial parsing
 * Empty matches are filtered out at the account level via transform
 */
const aiFlowEventMatchLooseSchema = z.preprocess(
  // Legacy alias: pre-rename payloads (recorded benchmark artifacts, an old
  // BYOAI prompt's pasted response) carry `trk` where the wire now says `rng`.
  (value) => {
    if (
      value !== null &&
      typeof value === 'object' &&
      !('rng' in value) &&
      'trk' in value
    ) {
      const { trk, ...rest } = value as Record<string, unknown>;
      return { ...rest, rng: trk };
    }
    return value;
  },
  z
    .object({
      flowId: requiredString, // UUID from scheduled event (abbreviated)
      pos: coercedInt, // Event position (abbreviated from eventPos)
      rng: nullableBoolean, // Due over a date range (period-accumulating flow)
      matches: z.array(aiTransactionMatchSchema), // No min - filtering happens at account level
    })
    .passthrough(), // Ignore extra fields AI might include (itemName, period)
);

/**
 * Matched flow event with one or more transaction matches (output type after filtering)
 */
const aiFlowEventMatchSchema = z
  .object({
    flowId: requiredString,
    pos: coercedInt,
    rng: nullableBoolean,
    matches: z.array(aiTransactionMatchSchema).min(1),
  })
  .passthrough();

/**
 * Account with matched events
 * Transform filters out events with empty matches (AI sometimes includes unmatched events)
 */
const aiAccountEventsSchema = z
  .object({
    actId: requiredString, // Account UUID (abbreviated)
    events: z.array(aiFlowEventMatchLooseSchema),
  })
  .passthrough()
  .transform((account) => ({
    ...account,
    events: account.events.filter((event) => event.matches.length > 0),
  }));

/**
 * Complete AI transaction matching response - array of accounts with events
 * Use this for parsing and validating AI responses.
 */
export const aiTransactionMatchingResponseSchema = z.array(
  aiAccountEventsSchema,
);

/**
 * Type exports
 */
export type AITransactionMatch = z.infer<typeof aiTransactionMatchSchema>;
export type AIFlowEventMatch = z.infer<typeof aiFlowEventMatchSchema>;
export type AIAccountEvents = z.infer<typeof aiAccountEventsSchema>;
export type AITransactionMatchingResponse = z.infer<
  typeof aiTransactionMatchingResponseSchema
>;
