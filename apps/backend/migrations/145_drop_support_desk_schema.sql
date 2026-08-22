-- Migration 145: drop the support desk schema left behind by 143 and 144.
--
-- WHY THIS EXISTS
--
-- Migrations 143_support_tickets.sql and 144_admin_desk.sql shipped with
-- PRs #594 and #599 and ran against production on 2026-08-19 and 2026-08-21.
-- Their application code was then rebased out of main (main returned to
-- #593), so every object they created is now orphaned: no route, repository,
-- job or schema in the tree references any of it. This migration removes
-- them and restores the two shared objects they had modified in place.
--
-- The migration runner is forward-only (apps/backend/src/db/migrate.ts): it
-- has no down migrations, so a removal is itself a forward migration.
--
-- FRESH DATABASES
--
-- 143 and 144 no longer exist in the repository, so on a scratch database
-- (reset-local-db.sh, the e2e database, a new environment) their objects are
-- never created and every statement here must be a no-op. That is why every
-- drop is IF EXISTS and every restore is written to be correct whether or
-- not 143/144 ever ran.
--
-- IF THE SUPPORT DESK IS RE-LANDED
--
-- Do NOT resurrect the 143/144 filenames. Give the work new numbers (146+)
-- and delete this migration in the same change, or a scratch database will
-- create the schema and then drop it again in the same run.

-- ---------------------------------------------------------------------------
-- 1. The support desk tables.
-- ---------------------------------------------------------------------------
--
-- CASCADE takes the indexes, the foreign keys between these tables and the
-- trg_support_attachments_storage_delete trigger with them. Ordered children
-- first anyway so the CASCADE has nothing left to reach for.
--
-- Any rows are discarded. The feature was beta-gated and live for two days;
-- discarding it is the decision on record for this migration. Note that
-- DROP TABLE does not fire row triggers, so attachment objects are not
-- enqueued into pending_storage_deletions.

DROP TABLE IF EXISTS support_ticket_events CASCADE;
DROP TABLE IF EXISTS support_attachments CASCADE;
DROP TABLE IF EXISTS support_messages CASCADE;
DROP TABLE IF EXISTS support_tickets CASCADE;
DROP TABLE IF EXISTS support_macros CASCADE;
DROP TABLE IF EXISTS staff_audit_log CASCADE;

-- ---------------------------------------------------------------------------
-- 2. The is_staff guard trigger, then the functions.
-- ---------------------------------------------------------------------------
--
-- The trigger is dropped before its function: DROP FUNCTION refuses while a
-- trigger still depends on it, and this file never uses CASCADE on a
-- function (that would silently take unrelated dependents with it).

DROP TRIGGER IF EXISTS trg_users_is_staff_guard ON users;

DROP FUNCTION IF EXISTS public.fn_guard_users_is_staff();
DROP FUNCTION IF EXISTS public.fn_set_staff(TEXT, BOOLEAN, TEXT, TEXT);
DROP FUNCTION IF EXISTS public.fn_enqueue_support_attachment_deletion();
DROP FUNCTION IF EXISTS public.fn_admin_frontend_error_groups(timestamptz, integer);
DROP FUNCTION IF EXISTS public.fn_admin_frontend_error_detail(uuid);

-- ---------------------------------------------------------------------------
-- 3. v_users loses is_staff.
-- ---------------------------------------------------------------------------
--
-- CREATE OR REPLACE VIEW can append a column but cannot remove one, so the
-- view is dropped and recreated. The column list below is migration 070's
-- definition verbatim (070_add_user_disabled.sql), which is what 143 had
-- copied and appended is_staff to. Nothing else in the schema selects from
-- v_users, so the drop has no dependents.
--
-- users.is_staff is dropped between the two statements: the view depends on
-- the column, so the column cannot go first.

DROP VIEW IF EXISTS public.v_users;

ALTER TABLE users DROP COLUMN IF EXISTS is_staff;

CREATE VIEW public.v_users AS
SELECT id,
    firebase_uid,
    email AS eml,
    username AS un,
    provider AS prv,
    locale AS loc,
    profile_visible AS vis,
    budgets_visible AS "visBudgets",
    themes_visible AS "visThemes",
    icon_sets_visible AS "visIconSets",
    last_login AS "in",
    created_at AS up,
    signup_country,
    signup_ip_address,
    attested_us_resident,
    ugc_consent_accepted_at,
    beta_features AS beta,
    disabled_at
FROM public.users u;

ALTER VIEW v_users OWNER TO db_owner;

-- ---------------------------------------------------------------------------
-- 4. notifications.type loses support_reply, and KEEPS the two lifecycle
--    types 143 added.
-- ---------------------------------------------------------------------------
--
-- REMINDER from the 2026-05-07 incident: a notification type NOT in this
-- constraint fails silently at insert when the caller swallows errors. The
-- full member list is restated (never a partial list).
--
-- 'support_reply' goes: nothing inserts it any more.
--
-- 'account_removal_notice' and 'plaid_removal_scheduled' STAY. They are not
-- part of the support desk. Both are members of the shared
-- NotificationTypeSchema and both are inserted at runtime by code that is
-- still in the tree (inactive-account-removal.job.ts:195 and
-- plaid-lapsed-reaper.job.ts:251), but neither had ever been added to this
-- constraint: 079 and every migration after it omitted them, so both inserts
-- had been failing the CHECK. 143 fixed that in passing. Reverting to the
-- literal 079 list would reintroduce the bug, so the fix is carried forward
-- here on its own.
--
-- 'app_update' is deliberately absent: it is a client-side-only type that is
-- never persisted to this table.

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'notifications_type_check'
  ) THEN
    ALTER TABLE notifications DROP CONSTRAINT notifications_type_check;
  END IF;

  ALTER TABLE notifications ADD CONSTRAINT notifications_type_check
    CHECK (type IN (
      -- Sharing / collaboration
      'budget_invite', 'budget_updated', 'access_changed', 'access_revoked',
      'budget_deleted', 'user_left', 'owner_demoted',
      -- Community publishing
      'theme_published', 'icon_set_published',
      -- Bank linking (Plaid). Added in migration 059.
      'plaid_reauth_required', 'plaid_consent_expiring', 'plaid_connection_restored',
      -- Bill due digest (daily reminder cron). Added in migration 068.
      'bill_due_digest',
      -- Receipt insights (opt-in retention pushes). Added in migration 079.
      'receipt_price_low', 'receipt_recap_annual',
      -- Lifecycle notices. Inserted at runtime by inactive-account-removal.job.ts
      -- and plaid-lapsed-reaper.job.ts. First admitted to this constraint by
      -- migration 143; kept here for the reason in the comment above.
      'account_removal_notice', 'plaid_removal_scheduled',
      -- Catch-all for ad-hoc system notices
      'system'
    ));
END $$;

-- ---------------------------------------------------------------------------
-- 5. Grants, guarded on the role existing.
-- ---------------------------------------------------------------------------
--
-- Only v_users needs a grant restated: DROP VIEW discarded the one 070 and
-- 143 had issued. Every other object in this file was dropped, and a dropped
-- object's grants go with it. db_app is created by infrastructure, so the
-- grant is guarded the way 143 and 118 guard theirs.

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'db_app') THEN
    GRANT SELECT ON v_users TO db_app;
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 6. Forget 143 and 144 in the migration ledger.
-- ---------------------------------------------------------------------------
--
-- migrate.ts skips any filename already recorded in `migrations`. Production
-- holds rows for both files, but the files are gone from the repository, so
-- those rows describe schema that no longer exists and no longer will. They
-- are removed so the ledger matches the tree.
--
-- On a scratch database the rows were never written and this deletes nothing.

DELETE FROM migrations
WHERE name IN ('143_support_tickets.sql', '144_admin_desk.sql');
