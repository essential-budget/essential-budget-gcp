import {
  BudgetAnalysisAIResponseSchema,
  aiBudgetDataRawSchema,
  aiTransactionMatchingRawSchema,
} from '@my-eb-app/shared';
import { z } from 'zod';
import { AccountSectionSchema } from '../../services/auto-resolve.input';
import { FixtureProvenanceSchema } from './fixture';

const sha256Schema = z.string().regex(/^[a-f0-9]{64}$/);

const fileSectionSchema = z
  .object({
    accountName: z.string().min(1),
    content: z.string(),
    plaidAccountId: z.string().uuid().optional(),
    recurringStreams: z
      .array(
        z
          .object({
            merchantName: z.string(),
            frequency: z.string(),
            lastAmount: z.number().int(),
            isActive: z.boolean(),
            streamId: z.string().optional(),
            streamType: z.string().optional(),
            categoryPrimary: z.string().optional(),
          })
          .strict(),
      )
      .optional(),
  })
  .strict();

const expectedBudgetFlowSchema = z
  .object({
    name: z.string().min(1),
    accountName: z.string().min(1),
    categoryType: z.enum(['I', 'E', 'T']),
    amount: z.number().int(),
    frequency: z.enum([
      'weekly',
      'biweekly',
      'semi_monthly',
      'monthly',
      'quarterly',
      'annually',
    ]),
    tracking: z.boolean(),
    auto: z.boolean(),
    bankMerchant: z.string().nullable(),
    plaidStreamId: z.string().nullable(),
    transferDestination: z.string().nullable(),
  })
  .strict();

export const BudgetCreateFixtureCaseSchema = z
  .object({
    case_id: z.string().min(1),
    input: z
      .object({
        budgetName: z.string().min(1),
        currency: z.literal('USD'),
        fileSections: z.array(fileSectionSchema).min(1),
      })
      .strict(),
    expected: z
      .object({
        response: aiBudgetDataRawSchema,
        accounts: z.array(z.string().min(1)).min(1),
        flows: z.array(expectedBudgetFlowSchema),
        forbiddenFlowNames: z.array(z.string().min(1)),
        invariants: z.array(z.string().min(1)).min(1),
        prompt_hash: sha256Schema,
        schema_hash: sha256Schema,
      })
      .strict(),
  })
  .strict();

const analysisFlowSchema = z
  .object({
    flowId: z.string().uuid(),
    name: z.string().min(1),
    amount: z.number().int(),
    frequency: z.string().min(1),
    accountName: z.string().min(1),
    bnk: z.string().nullable().optional(),
    isTracking: z.boolean().optional(),
    plaidStreamId: z.string().nullable().optional(),
  })
  .strict();

export const BudgetAnalyzeFixtureCaseSchema = z
  .object({
    case_id: z.string().min(1),
    input: z
      .object({
        budgetFlows: z.array(analysisFlowSchema),
        accountSections: z.array(
          z
            .object({
              accountName: z.string().min(1),
              transactions: z.string(),
            })
            .strict(),
        ),
        recurringStreams: z.array(
          z
            .object({
              streamId: z.string().min(1),
              merchant: z.string().min(1),
              frequency: z.string().min(1),
              amount: z.number().int(),
              accountName: z.string().min(1),
            })
            .strict(),
        ),
        categories: z.array(
          z
            .object({
              name: z.string().min(1),
              parentName: z.string().nullable().optional(),
              type: z.enum(['I', 'E', 'T']),
            })
            .strict(),
        ),
      })
      .strict(),
    expected: z
      .object({
        response: BudgetAnalysisAIResponseSchema,
        invariants: z.array(z.string().min(1)).min(1),
        prompt_hash: sha256Schema,
        schema_hash: sha256Schema,
      })
      .strict(),
  })
  .strict();

/**
 * Recorded artifacts predate the trk -> rng wire rename (transaction-tracking
 * retirement). Map the legacy key on each event so published benchmark
 * history stays loadable without touching the production schema.
 */
const legacyTrkToRng = (value: unknown): unknown => {
  if (!Array.isArray(value)) return value;
  return value.map((account) => {
    if (
      account === null ||
      typeof account !== 'object' ||
      !Array.isArray((account as { events?: unknown }).events)
    ) {
      return account;
    }
    const acct = account as { events: unknown[] };
    return {
      ...acct,
      events: acct.events.map((event) => {
        if (
          event !== null &&
          typeof event === 'object' &&
          !('rng' in event) &&
          'trk' in event
        ) {
          const { trk, ...rest } = event as Record<string, unknown>;
          return { ...rest, rng: trk };
        }
        return event;
      }),
    };
  });
};

export const TransactionMatchFixtureCaseSchema = z
  .object({
    case_id: z.string().min(1),
    input: z
      .object({
        accountSections: z.array(AccountSectionSchema).min(1),
        existingHashes: z.array(z.string().regex(/^[a-f0-9]{16}$/)),
      })
      .strict(),
    expected: z
      .object({
        response: z.preprocess(legacyTrkToRng, aiTransactionMatchingRawSchema),
        filteredDuplicates: z.number().int().nonnegative(),
        invariants: z.array(z.string().min(1)).min(1),
      })
      .strict(),
  })
  .strict();

const budgetCreateFixtureSchema = z
  .object({
    suite_version: z.string().min(1),
    dataset_version: z.string().min(1),
    expected_version: z.string().min(1),
    feature_id: z.literal('budget-create'),
    benchmark_id: z.literal('budget-planning-objective-facts'),
    provenance: FixtureProvenanceSchema,
    cases: z.array(BudgetCreateFixtureCaseSchema).min(1),
  })
  .strict();

const budgetAnalyzeFixtureSchema = z
  .object({
    suite_version: z.string().min(1),
    dataset_version: z.string().min(1),
    expected_version: z.string().min(1),
    feature_id: z.literal('budget-analyze'),
    benchmark_id: z.literal('compare-budget-objective-facts'),
    provenance: FixtureProvenanceSchema,
    cases: z.array(BudgetAnalyzeFixtureCaseSchema).min(1),
  })
  .strict();

const transactionMatchFixtureSchema = z
  .object({
    suite_version: z.string().min(1),
    dataset_version: z.string().min(1),
    expected_version: z.string().min(1),
    feature_id: z.literal('transaction-match-deterministic'),
    benchmark_id: z.literal('production-deterministic-preservation'),
    provenance: FixtureProvenanceSchema,
    cases: z.array(TransactionMatchFixtureCaseSchema).min(1),
  })
  .strict();

export type BudgetCreateFixture = z.infer<typeof budgetCreateFixtureSchema>;
export type BudgetCreateFixtureCase = z.infer<
  typeof BudgetCreateFixtureCaseSchema
>;
export type BudgetAnalyzeFixture = z.infer<typeof budgetAnalyzeFixtureSchema>;
export type BudgetAnalyzeFixtureCase = z.infer<
  typeof BudgetAnalyzeFixtureCaseSchema
>;
export type TransactionMatchFixture = z.infer<
  typeof transactionMatchFixtureSchema
>;

const BUDGET_CREATE_FIXTURE_URL = new URL(
  '../../../test-data/ai-model-benchmarks/budget-planning/budget-create.v1.json',
  import.meta.url,
);
const BUDGET_ANALYZE_FIXTURE_URL = new URL(
  '../../../test-data/ai-model-benchmarks/budget-planning/budget-analyze.v1.json',
  import.meta.url,
);
const TRANSACTION_MATCH_FIXTURE_URL = new URL(
  '../../../test-data/ai-model-benchmarks/budget-planning/transaction-match.v1.json',
  import.meta.url,
);

export async function loadBudgetCreateFixtures(): Promise<BudgetCreateFixture> {
  const raw: unknown = await Bun.file(BUDGET_CREATE_FIXTURE_URL).json();
  return budgetCreateFixtureSchema.parse(raw);
}

export async function loadBudgetAnalyzeFixtures(): Promise<BudgetAnalyzeFixture> {
  const raw: unknown = await Bun.file(BUDGET_ANALYZE_FIXTURE_URL).json();
  return budgetAnalyzeFixtureSchema.parse(raw);
}

export async function loadTransactionMatchFixtures(): Promise<TransactionMatchFixture> {
  const raw: unknown = await Bun.file(TRANSACTION_MATCH_FIXTURE_URL).json();
  return transactionMatchFixtureSchema.parse(raw);
}
