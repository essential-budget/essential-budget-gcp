/**
 * RLS-scoped budget-structure fetch for the AI Sync engine (E2): the user's
 * real chart (categories with parents, flows with their schedules), read
 * through `budget_access` for a budget member. Consumed by the sync
 * proposal job (`receipt-budget-sync.service.ts`) and both applies as the
 * structure side of the build input.
 *
 * Read-only. (The deterministic `collecting | ready | built` proposal
 * engine this module used to orchestrate was superseded by the v2 Sync
 * engine, E1, and deleted; the structure fetch is what survives.)
 */

import type postgres from 'postgres';
import type {
  ExistingStructure,
  ExistingFlowLite,
} from './receipt-budget-structure';

type Sql = postgres.Sql | postgres.TransactionSql;

interface CategoryLiteRow {
  id: string;
  name: string;
  type: 'I' | 'E' | 'T';
  parent_id: string | null;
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
      SELECT c.id, c.name, c.type, c.parent_id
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
      parentId: row.parent_id,
    })),
    flows: [...flows.values()],
  };
}
