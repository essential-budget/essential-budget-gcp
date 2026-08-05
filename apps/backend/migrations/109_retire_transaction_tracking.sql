-- 109_retire_transaction_tracking.sql
--
-- Retire the Transaction Tracking flag (flows.track_actuals / API `trk`).
--
-- Why: receipts made the flag ambiguous. Turning tracking on used to be a
-- deliberate user statement carrying three meanings at once:
--   1. this flow's events can hold transactions,
--   2. this expense is due over a date range (occurrence to the day before
--      the next occurrence; one-time schedules use their explicit End Date),
--   3. show the spending progress bar on the planner row.
-- Confirming a receipt association also flips the flag on (D4a of the
-- receipt association plan), which silently turned a bill's due date into a
-- month-long range and hid the bill from the Unresolved Expenses report.
--
-- After this migration:
--   - meaning 1 is universal (every flow event can hold transactions),
--   - meaning 2 is flows.spans_period  (API `rng`),
--   - meaning 3 is flows.show_progress (API `prg`).
--
-- history.track_actuals is deliberately KEPT: it is an immutable snapshot
-- column baked into fn_search_history's return signature. The app stops
-- writing and reading it; dropping it would force a signature change on the
-- partitioned history stack for no behavioral gain.
--
-- Plan: docs/plans/2026-07-26-retire-transaction-tracking-slice-plan.md

-- 1) New columns -------------------------------------------------------------

ALTER TABLE flows ADD COLUMN IF NOT EXISTS show_progress boolean NOT NULL DEFAULT false;
ALTER TABLE flows ADD COLUMN IF NOT EXISTS spans_period boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN flows.show_progress IS
  'Show Spending Progress: render the transaction progress bar on planner rows for this flow.';
COMMENT ON COLUMN flows.spans_period IS
  'Due Over a Date Range: each event covers the window from its occurrence to the day before the next (one-time schedules use their End Date). Off = due on a single date.';

-- 2) Backfill (only while the legacy column still exists, so re-runs no-op) --

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'flows'
      AND column_name = 'track_actuals'
  ) THEN
    -- Base rule (plan D8): a tracked flow keeps both behaviors.
    UPDATE flows f
    SET show_progress = true, spans_period = true
    WHERE f.track_actuals = true;

    -- Refinement (plan D8): a tracked flow whose EVERY transaction carries
    -- receipt provenance was flipped by filing a receipt, not chosen by the
    -- user. It keeps the progress bar but stays a dated bill. A tracked flow
    -- with no transactions at all was user-chosen (the receipt flip only
    -- happens on confirm, which posts transactions), so it keeps both.
    UPDATE flows f
    SET spans_period = false
    WHERE f.track_actuals = true
      AND EXISTS (
        SELECT 1 FROM transactions t WHERE t.flow_id = f.id
      )
      AND NOT EXISTS (
        SELECT 1 FROM transactions t
        WHERE t.flow_id = f.id AND t.receipt_id IS NULL
      );
  END IF;
END $$;

-- 3) Recreate v_flows without trk (a view's column set cannot change via
--    CREATE OR REPLACE, so drop and recreate; definition otherwise identical
--    to the live view) ------------------------------------------------------

DROP VIEW IF EXISTS public.v_flows;

CREATE VIEW public.v_flows AS
 SELECT id,
    budget_id AS bgt,
    name AS nm,
    description AS des,
    account_id AS act,
    category_id AS cat,
    auto_pay AS auto,
    sort_order AS sort,
    bank_description AS bnk,
    show_progress AS prg,
    spans_period AS rng,
    ( SELECT COALESCE(json_agg(json_build_object('id', s.id, 'amt', s.amount, 'rep', s.is_repeating, 'weekly', s.is_weekly, 'evy', s.interval_every, 'on', s.one_time_date, 'beg', s.start_date, 'end', s.end_date, 'hasEnd', s.has_end, 'dts', ( SELECT COALESCE(array_agg(schedule_monthly_dates.day_of_month ORDER BY schedule_monthly_dates.day_of_month), ARRAY[]::integer[])
                   FROM schedule_monthly_dates
                  WHERE schedule_monthly_dates.schedule_id = s.id), 'dys', ( SELECT COALESCE(array_agg(schedule_weekdays.day_of_week ORDER BY schedule_weekdays.day_of_week), ARRAY[]::integer[])
                   FROM schedule_weekdays
                  WHERE schedule_weekdays.schedule_id = s.id), 'res', ( SELECT COALESCE(array_agg(schedule_resolved_positions."position" ORDER BY schedule_resolved_positions."position"), ARRAY[]::integer[])
                   FROM schedule_resolved_positions
                  WHERE schedule_resolved_positions.schedule_id = s.id), 'del', ( SELECT COALESCE(array_agg(schedule_deleted_positions."position" ORDER BY schedule_deleted_positions."position"), ARRAY[]::integer[])
                   FROM schedule_deleted_positions
                  WHERE schedule_deleted_positions.schedule_id = s.id))), '[]'::json)
           FROM schedules s
          WHERE s.flow_id = i.id) AS sch,
    ( SELECT COALESCE(json_agg(json_build_object('h', th.hash, 'd', th.processed_date) ORDER BY th.processed_date DESC), '[]'::json)
           FROM transaction_hashes th
          WHERE th.flow_id = i.id) AS "txHsh"
   FROM flows i;

ALTER VIEW public.v_flows OWNER TO db_owner;
GRANT SELECT ON public.v_flows TO db_app;

-- 4) Drop the legacy column and its partial index ----------------------------

DROP INDEX IF EXISTS public.idx_items_track;
ALTER TABLE flows DROP COLUMN IF EXISTS track_actuals;
