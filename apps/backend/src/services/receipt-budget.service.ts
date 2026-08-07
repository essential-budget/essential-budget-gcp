/**
 * Receipt budget proposal service (receipt-first workflow).
 *
 * RLS-scoped orchestration for the pure engine in
 * `receipt-budget.compute.ts`: fetches the budget's eligible receipt facts
 * through the reports' single eligibility query (`fetchReportFacts`, so the
 * proposal can never disagree with the reports about which receipts count),
 * scopes them to the dominant currency exactly like every report, fetches
 * the budget's existing structure (categories, flows, schedules), and
 * returns the computed `collecting | ready | built` payload.
 *
 * Read-only: no writes, no AI, no rate limit. The apply route (slice 5)
 * owns every mutation.
 */

import { sql as defaultSql } from '../db/config';
import type postgres from 'postgres';
import type { ReceiptBudgetProposal } from '@my-eb-app/shared/schemas/budget-tracker';
import {
  fetchReportFacts,
  scopeToDominantCurrency,
} from './receipt-reports.service';
import {
  computeBudgetProposal,
  type ExistingStructure,
  type ExistingFlowLite,
} from './receipt-budget.compute';

type Sql = postgres.Sql | postgres.TransactionSql;

interface CategoryLiteRow {
  id: string;
  name: string;
  type: 'I' | 'E' | 'T';
}

interface FlowScheduleRow {
  flow_id: string;
  flow_name: string;
  category_id: string;
  schedule_id: string | null;
  amount: number | string | null;
  is_repeating: boolean | null;
  is_weekly: boolean | null;
  /** Cadence multiplier (3 = quarterly); NULL means every 1. */
  interval_every: number | string | null;
  /** COUNT(*) of schedule_monthly_dates rows (bigint: may arrive as string). */
  monthly_dates_count: number | string | null;
}

/**
 * The budget's current structure, RLS-scoped to a member (read access via
 * budget_access). Flows arrive with their schedules; a flow with no
 * schedules still appears (its category counts as structure).
 */
export async function fetchBudgetStructure(
  pgUserId: string,
  budgetId: string,
  sql: Sql,
): Promise<ExistingStructure> {
  // Independent reads: run concurrently (page-load waterfall rule).
  const [categoryRows, flowRows] = await Promise.all([
    sql<CategoryLiteRow[]>`
      SELECT c.id, c.name, c.type
      FROM categories c
      INNER JOIN budget_access ba ON ba.budget_id = c.budget_id
      WHERE c.budget_id = ${budgetId}::uuid
        AND ba.shared_with_user_id = ${pgUserId}::uuid
        AND ba.accepted_at IS NOT NULL
    `,
    sql<FlowScheduleRow[]>`
      SELECT i.id AS flow_id, i.name AS flow_name, i.category_id,
             s.id AS schedule_id, s.amount, s.is_repeating, s.is_weekly,
             s.interval_every,
             (SELECT COUNT(*) FROM schedule_monthly_dates smd
               WHERE smd.schedule_id = s.id) AS monthly_dates_count
      FROM flows i
      INNER JOIN budget_access ba ON ba.budget_id = i.budget_id
      LEFT JOIN schedules s ON s.flow_id = i.id
      WHERE i.budget_id = ${budgetId}::uuid
        AND ba.shared_with_user_id = ${pgUserId}::uuid
        AND ba.accepted_at IS NOT NULL
      ORDER BY i.id, s.id
    `,
  ]);

  const flows = new Map<string, ExistingFlowLite>();
  for (const row of flowRows) {
    let flow = flows.get(row.flow_id);
    if (!flow) {
      flow = {
        id: row.flow_id,
        nm: row.flow_name,
        catId: row.category_id,
        schedules: [],
      };
      flows.set(row.flow_id, flow);
    }
    if (row.schedule_id != null) {
      flow.schedules.push({
        id: row.schedule_id,
        amt: Number(row.amount),
        repeating: row.is_repeating === true,
        weekly: row.is_weekly === true,
        intervalEvery:
          row.interval_every == null ? null : Number(row.interval_every),
        monthlyDatesCount: Number(row.monthly_dates_count ?? 0),
      });
    }
  }

  return {
    categories: categoryRows.map((row) => ({
      id: row.id,
      nm: row.name,
      typ: row.type,
    })),
    flows: [...flows.values()],
  };
}

/** The `collecting | ready | built` proposal payload for a budget member. */
export async function buildBudgetProposal(
  pgUserId: string,
  budgetId: string,
  sql: Sql = defaultSql,
): Promise<ReceiptBudgetProposal> {
  // Facts and structure are independent reads: run concurrently.
  const [raw, structure] = await Promise.all([
    fetchReportFacts(pgUserId, budgetId, sql),
    fetchBudgetStructure(pgUserId, budgetId, sql),
  ]);
  const { facts, cur } = scopeToDominantCurrency(raw);
  return computeBudgetProposal(facts, structure, cur);
}
