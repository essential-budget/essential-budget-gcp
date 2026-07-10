-- Migration 106: index-served default sort + keyset tiebreakers for the
-- receipts list.
--
-- The list endpoint (receipt.repository.ts listByBudget) orders by
-- COALESCE(receipt_date, created_at::date), but idx_receipts_budget_date
-- covered only the raw receipt_date column, so Postgres sorted the budget's
-- entire receipt set on every page request. Replace it with an expression
-- index matching the query's exact ORDER BY, including the created_at/id
-- keyset-pagination tiebreakers, so a page fetch in either direction is a
-- pure index scan (backward scan serves ASC).
--
-- created_at::date is pinned to UTC via AT TIME ZONE 'UTC' because the bare
-- cast depends on the session timezone and is therefore not immutable (not
-- indexable); dates are UTC by app convention. The repository query uses the
-- identical expression so the planner matches the index.
--
-- No NULLS qualifier on the sort expression: COALESCE makes it non-null, so
-- placement is irrelevant, and omitting it in both index and query keeps one
-- index usable for both directions (a DESC NULLS LAST index cannot serve an
-- ASC NULLS LAST scan).
--
-- The budget_id prefix keeps serving every budget-scoped receipts lookup that
-- previously leaned on idx_receipts_budget_date (including the recap and
-- contribution cron jobs, which are budget-bounded).

DROP INDEX IF EXISTS idx_receipts_budget_date;

CREATE INDEX IF NOT EXISTS idx_receipts_budget_sort_date
  ON receipts (
    budget_id,
    (COALESCE(receipt_date, (created_at AT TIME ZONE 'UTC')::date)) DESC,
    created_at DESC,
    id DESC
  );
