-- Migration 149: support desk C - canned replies (macros)
-- (milestone docs/plans/2026-09-06-support-desk-c-milestone.md, R1 and R2,
-- locked decisions S3 and S4; slice plan
-- docs/plans/2026-09-06-support-desk-c-slice-plan.md, slice A.1 and
-- representation decision 1; ground truth
-- docs/plans/2026-09-06-support-desk-c-ground-truth.md §2;
-- docs/core-platform/features/support-tickets/admin-desk.md).
--
-- WHAT IT LAYS DOWN, AND WHY.
--
--   `support_macros` is one table: the reusable reply texts a staff member
--   picks in the desk's composer instead of retyping the same answer. It is
--   staff-only data. It hangs off no budget and no ticket, so it carries no
--   `user_id` and no budget_access path: the ONLY thing that may read or write
--   it is the staff router behind requireAdminKey -> requireAuth ->
--   requireStaff, and every statement the repository issues re-proves the
--   caller's `users.is_staff` in its own SQL (slice A.2).
--
--   `category` is NULLABLE ON PURPOSE (S4): a macro with a category is offered
--   for tickets of that category, and a macro with NULL is offered for every
--   ticket ("global"). The CHECK therefore reads
--   `category IS NULL OR category IN (<the six>)` rather than making the
--   column NOT NULL. The six members are the closed set of parent-plan D42,
--   the same list `support_tickets.category` carries (migration 148) and the
--   same list `SupportCategorySchema` carries in `packages/shared`
--   (`schemas/support/enums.ts`). The integration test asserts EXACT member
--   parity between this CHECK and that schema, in both directions: a member
--   added on one side and not the other fails there, not at the first insert
--   in production.
--
--   `title` and `body` carry length CHECKs (1..80 and 1..5000) rather than
--   `varchar(n)`, matching the repository's constraint style, and their bounds
--   are the Zod bounds of `CreateMacroSchema` in `packages/admin-shared`
--   (`body` reuses the shared `SUPPORT_MESSAGE_MAX` of 5000, so a macro can
--   never be longer than the message it fills). Double validation: Zod refuses
--   an over-long title before the request reaches SQL, and the CHECK is the
--   backstop for anything that ever writes the table another way.
--
--   `created_by` and `updated_by` are `uuid NULL REFERENCES users(id) ON
--   DELETE SET NULL`, the same choice migration 148 made for
--   `support_messages.author_user_id`: a macro is shared team property, so
--   deleting the staff account that wrote it must not delete the team's canned
--   replies. The account-deletion integration spec asserts exactly that.
--   `updated_by` is written by the repository on every write (R2), which is
--   why it is a column and not derived.
--
--   `idx_support_macros_category` supports the desk's one read shape (the
--   composer lists the ticket's category plus the NULL globals).
--
-- Ownership and grants: `OWNER TO db_owner`, CRUD to `db_app`, inside the
-- `pg_roles` guard, because the types pipeline builds a scratch database
-- (`my_eb_app_schema_types`) where infrastructure roles may be absent.
--
-- Idempotent: CREATE TABLE IF NOT EXISTS, CREATE INDEX IF NOT EXISTS, COMMENT
-- and the grants restated. Applying the file twice is a no-op the second time;
-- the integration test does exactly that.
--
-- Deletion: nothing cascades from `users` here by design (see `created_by`
-- above), so `fn_delete_user` (031) is NOT changed.

-- ---------------------------------------------------------------------------
-- 1. support_macros
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS support_macros (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- NULL = a global macro, offered for every ticket (S4). Otherwise one of
  -- the six categories of parent plan D42, exactly as support_tickets.category
  -- and SupportCategorySchema carry them.
  category   text NULL
             CHECK (category IS NULL OR category IN ('bug', 'account', 'payment', 'feature_request', 'question', 'feedback')),
  -- 1..80 characters AFTER trimming, because `macroTitle` is
  -- `z.string().trim().min(1).max(80)` and Zod trims BEFORE it bounds. A
  -- CHECK on the untrimmed value is not the same predicate: it admits a
  -- whitespace-only title that Zod refuses, and this column's whole job is
  -- to be the backstop for a write that does not come through Zod.
  --
  -- The character set is explicit because bare `btrim(x)` strips SPACES
  -- ONLY, while JS `.trim()` strips every whitespace character - so a
  -- tab-only title would have passed a bare-btrim CHECK and still failed
  -- Zod, which is the same hole one size smaller.
  title      text NOT NULL
             CONSTRAINT support_macros_title_check
             CHECK (char_length(btrim(title, E' \t\n\r\f\v')) BETWEEN 1 AND 80),
  -- 1..5000 characters after trimming (CreateMacroSchema, SUPPORT_MESSAGE_MAX).
  body       text NOT NULL
             CONSTRAINT support_macros_body_check
             CHECK (char_length(btrim(body, E' \t\n\r\f\v')) BETWEEN 1 AND 5000),
  -- SET NULL, not CASCADE: a departed staff member's canned replies stay with
  -- the team, the way their ticket replies stay in customers' threads (148).
  created_by uuid NULL REFERENCES users(id) ON DELETE SET NULL,
  updated_by uuid NULL REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE support_macros OWNER TO db_owner;

COMMENT ON TABLE support_macros IS
  'Canned staff replies for the support desk (migration 149). Staff-only: no user_id and no budget path, readable and writable only through the /api/admin/support/macros routes behind requireAdminKey -> requireAuth -> requireStaff, whose every statement re-proves users.is_staff. category NULL is a global macro offered for every ticket; otherwise one of the six categories of parent plan D42. created_by/updated_by are SET NULL on account deletion so a departed staff member''s macros stay with the team; updated_by is rewritten on every edit.';

COMMENT ON COLUMN support_macros.category IS
  'NULL = global (offered for every ticket, decision S4); otherwise one of the six SupportCategorySchema members, held in step with packages/shared by the integration test.';

COMMENT ON COLUMN support_macros.updated_by IS
  'The staff member whose write produced the current row state; rewritten by the repository on every create and patch (R2).';

CREATE INDEX IF NOT EXISTS idx_support_macros_category
  ON support_macros (category);

-- ---------------------------------------------------------------------------
-- 2. Grants, guarded on the role existing.
-- ---------------------------------------------------------------------------

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'db_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON support_macros TO db_app;
  END IF;
END $$;
