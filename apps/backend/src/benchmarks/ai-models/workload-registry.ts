import { buildBudgetAnalyzeBenchmarkCase } from './budget-analyze';
import { buildBudgetCreateBenchmarkCase } from './budget-create';
import {
  loadBudgetAnalyzeFixtures,
  loadBudgetCreateFixtures,
  loadTransactionMatchFixtures,
  type TransactionMatchFixture,
} from './budget-planning-fixture';
import { buildIconMetadataBenchmarkCase } from './icon-metadata';
import { buildProductFlowMapBenchmarkCase } from './product-flow-map';
import { buildReceiptBudgetBuildBenchmarkCase } from './receipt-budget-build';
import { buildFrontOfPackageBenchmarkCase } from './receipt-front-of-package';
import { loadReceiptBudgetBuildFixture } from './receipt-budget-build-fixture';
import { buildReceiptParseBenchmarkCase } from './receipt-parse';
import {
  loadFrontOfPackageFixture,
  loadProductFlowMapFixture,
  loadReceiptParseBenchmarkFixture,
  loadRecipePhotoReviewFixture,
  loadRecipeScanFixture,
} from './receipt-shopping-fixture';
import { buildRecipePhotoReviewBenchmarkCase } from './recipe-photo-review';
import { buildRecipeScanBenchmarkCase } from './recipe-scan';
import {
  BENCHMARK_FEATURE_IDS,
  type BenchmarkFeatureId,
} from './selection-policy';
import type { StructuredFinancialContract } from './structured-financial-runner';
import { buildThemeColorsBenchmarkCase } from './theme-colors';
import { loadCreativeBenchmarkFixtures } from './creative-fixture';

export const DETERMINISTIC_FEATURE_ID = 'transaction-match-deterministic';

export interface BenchmarkWorkloadRegistry {
  contracts: StructuredFinancialContract[];
  transactionFixture: TransactionMatchFixture | null;
  registeredFeatureIds: string[];
}

async function loadBudgetContracts(): Promise<StructuredFinancialContract[]> {
  const [create, analyze] = await Promise.all([
    loadBudgetCreateFixtures(),
    loadBudgetAnalyzeFixtures(),
  ]);
  return [
    ...create.cases.map((item) => buildBudgetCreateBenchmarkCase(create, item)),
    ...analyze.cases.map((item) =>
      buildBudgetAnalyzeBenchmarkCase(analyze, item),
    ),
  ];
}

async function loadReceiptContracts(): Promise<StructuredFinancialContract[]> {
  const [parse, flow, recipe, photo, build, front] = await Promise.all([
    loadReceiptParseBenchmarkFixture(),
    loadProductFlowMapFixture(),
    loadRecipeScanFixture(),
    loadRecipePhotoReviewFixture(),
    loadReceiptBudgetBuildFixture(),
    loadFrontOfPackageFixture(),
  ]);
  const recipeContracts = await Promise.all(
    recipe.cases.map((item) => buildRecipeScanBenchmarkCase(recipe, item)),
  );
  const photoContracts = await Promise.all(
    photo.cases.map((item) => buildRecipePhotoReviewBenchmarkCase(photo, item)),
  );
  const frontContracts = await Promise.all(
    front.cases.map((item) => buildFrontOfPackageBenchmarkCase(front, item)),
  );
  return [
    ...parse.cases.map((item) => buildReceiptParseBenchmarkCase(parse, item)),
    ...flow.cases.map((item) => buildProductFlowMapBenchmarkCase(flow, item)),
    ...recipeContracts,
    ...photoContracts,
    ...build.cases.map((item) =>
      buildReceiptBudgetBuildBenchmarkCase(build, item),
    ),
    ...frontContracts,
  ];
}

async function loadCreativeContracts(): Promise<StructuredFinancialContract[]> {
  const { themes, icons } = await loadCreativeBenchmarkFixtures();
  const iconContracts = await Promise.all(
    icons.cases.map((item) => buildIconMetadataBenchmarkCase(icons, item)),
  );
  return [
    ...themes.cases.map((item) => buildThemeColorsBenchmarkCase(themes, item)),
    ...iconContracts,
  ];
}

export function assertCompleteBenchmarkRegistry(
  contracts: StructuredFinancialContract[],
): void {
  const featureIds = new Set(contracts.map((contract) => contract.featureId));
  const missing = BENCHMARK_FEATURE_IDS.filter((id) => !featureIds.has(id));
  if (missing.length > 0) {
    throw new Error(
      `Benchmark workload registry is incomplete: ${missing.join(', ')}`,
    );
  }
}

export async function loadBenchmarkWorkloadRegistry(
  featureFilter?: ReadonlySet<
    BenchmarkFeatureId | typeof DETERMINISTIC_FEATURE_ID
  >,
): Promise<BenchmarkWorkloadRegistry> {
  const [contracts, transactionFixture] = await Promise.all([
    Promise.all([
      loadBudgetContracts(),
      loadReceiptContracts(),
      loadCreativeContracts(),
    ]).then((groups) => groups.flat()),
    loadTransactionMatchFixtures(),
  ]);
  assertCompleteBenchmarkRegistry(contracts);
  const filteredContracts = featureFilter
    ? contracts.filter((contract) => featureFilter.has(contract.featureId))
    : contracts;
  const includeDeterministic =
    !featureFilter || featureFilter.has(DETERMINISTIC_FEATURE_ID);
  const registeredFeatureIds = [
    ...new Set(filteredContracts.map((contract) => contract.featureId)),
    ...(includeDeterministic ? [DETERMINISTIC_FEATURE_ID] : []),
  ].sort();
  return {
    contracts: filteredContracts,
    transactionFixture: includeDeterministic ? transactionFixture : null,
    registeredFeatureIds,
  };
}
