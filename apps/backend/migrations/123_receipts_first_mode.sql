-- Migration 123: Receipts-first budget mode flag + welcome_complete read path
--
-- Receipt-based budgeting, slice 1 (plan 2026-08-06, decisions D2 and D4).
--
-- 1. budgets.receipts_first (D2): a budget-level mode flag set at creation by
--    the receipt-first entry points (the Welcome modal's "Start by capturing
--    receipts" fork and the Create Budget dialog's "From Receipts" source).
--    It is never flipped automatically. Classic budgets keep the default
--    false and are completely unchanged.
--
-- 2. v_settings."welcomeComplete" (D4 foundation): user_settings.welcome_complete
--    has existed since migration 005 and is written by
--    POST /api/onboarding/complete-welcome, but v_settings never selected it,
--    so the client could not read it back and the Welcome modal gating could
--    not rely on it. Surface it through the view the settings load path reads.
--    COALESCE guards any pre-005 rows that hold NULL instead of false.
--
-- Idempotent: ADD COLUMN IF NOT EXISTS + CREATE OR REPLACE VIEW (the new
-- view column is appended last, which CREATE OR REPLACE VIEW allows).

-- Step 1: the receipts-first mode flag (D2).
ALTER TABLE public.budgets
  ADD COLUMN IF NOT EXISTS receipts_first boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN public.budgets.receipts_first IS
  'Receipts-first workflow mode (plan 2026-08-06 D2). Set at creation by the receipt-first entry points; never flipped automatically. Drives the Receipts-Setup-Planner-Reports-More tab order and the receipts journey surfaces. Classic budgets stay false.';

-- budgets grants are table-level (migration 001 + CLAUDE.md), so the new
-- column is already covered by the existing GRANT ... ON budgets TO db_app.

-- Step 2: surface welcome_complete through v_settings (D4 foundation).
-- Column list matches migration 069 exactly, with "welcomeComplete" appended.
CREATE OR REPLACE VIEW public.v_settings AS
 SELECT us.user_id,
    us.user_id AS id,
    us.last_selected_budget_id AS bgt,
    us.planner_header_type AS "plnHd",
    us.max_events_per_day AS "maxEvtDay",
    us.timezone AS tz,
    us.ai_enabled AS "aiEnabled",
    us.ai_reasoning_level AS "aiReasoningLevel",
    us.use_integrated_ai AS "useIntegratedAI",
    COALESCE(us.welcome_complete, false) AS "welcomeComplete"
   FROM public.user_settings us;

ALTER VIEW public.v_settings OWNER TO db_owner;
GRANT SELECT ON public.v_settings TO db_app;
