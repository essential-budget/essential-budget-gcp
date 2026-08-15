-- Migration 135: WHO a remembered product name belongs to - one person, or one
-- budget (barcode identity milestone, slice A.1; decisions B4 and B5).
--
-- WHY THIS REVERSES MIGRATIONS 133 AND 134. Those two scoped the name memory to
-- a budget and said so in the table comment, because a correction was treated as
-- one budget's judgment. Measured use says the opposite: a person who fixes
-- "SBR 8OZ PN" once expects it fixed in every budget they open, and today they
-- re-fix it in each one. B4 makes a product record follow the USER across all
-- their budgets. B5 keeps the budget half as well, so a correction made INSIDE a
-- shared budget still reaches the other members' next scan. The reversal is
-- deliberate and recorded in the milestone, not a drift discovered here.
--
-- THE SHAPE: EXACTLY ONE OWNER PER ROW.
--   * `owner_user_id` - the person's own memory, read in every budget they open.
--   * `owner_budget_id` - the budget's memory, read by every member of it.
--   * a CHECK that exactly one is set, so no row is owned by both and none by
--     neither. A row owned by both would make "whose correction is this" a
--     question with two answers; a row owned by neither is unreachable, which is
--     the same bug migration 134's `has_key` CHECK exists to prevent one level
--     down.
--
-- THE WRITE SHAPE (R2). A correction ALWAYS writes the person's row, and one
-- made INSIDE a shared budget ALSO writes that budget's row: two rows, one per
-- owner, never one row wearing both. A correction made in a PRIVATE budget
-- writes the person's row ONLY - a row owned by that budget would say nothing
-- the person's row does not already say, since the person reads their own row
-- in every budget they open (B4), and it would make the count two where R2's
-- acceptance test requires one. Two rows for the shared case is what lets the
-- person keep their own name after they leave that budget, and what stops a
-- budget's name from following a member who never corrected anything.
--
-- WHAT IS SHARED, AND WHAT IS NOT. A correction is deliberately NOT confined to
-- the budget it was made in - not for its author, who reads their own row
-- everywhere. That is the boundary B4 removes, and the point of the reversal.
-- The guarantee is the other two halves: no OTHER person ever reads your row,
-- and a budget's row - the one every member of it reads - is written only by a
-- correction actually made in that budget. So nothing a person corrected in a
-- private budget ever reaches another member of a shared one.
--
-- RENAME, NOT A SECOND COLUMN (R3). `budget_id` already IS the budget owner, so
-- it is renamed rather than copied. Two columns holding one fact is how they
-- drift. The rename is also the strongest possible form of the "no row is lost
-- and none is attributed to a person" guarantee: existing rows are not moved,
-- re-inserted or re-keyed, they simply keep the value they had under the name
-- that now describes it, and the CHECK added below is validated against every
-- one of them - so if any pre-existing row were not budget-owned, this migration
-- would fail rather than mislabel it.
--
-- WHAT STAYS TRUE. The table still holds a display NAME and nothing else (D3):
-- no `product_canonical`, `quantity` or `unit` column is added here either, so a
-- private correction still cannot re-enter shared community data through the
-- next scan. Both keys from migration 134 (the printed code, and the merchant
-- plus printed abbreviation) survive unchanged; only the owner side of each key
-- widens.
--
-- ACCOUNT DELETION. `owner_user_id` cascades from `users`, matching how
-- `owner_budget_id` cascades from `budgets` and how `fn_delete_user` has always
-- worked (migration 031: it deletes the user row and lets foreign keys do the
-- rest). A person's own remembered names go with the person; a shared budget's
-- remembered names belong to the budget and stay with it. `SET NULL` is not an
-- option: it would leave a row owned by nobody, which the CHECK below refuses.

-- ---------------------------------------------------------------------------
-- 1. The owner columns.
-- ---------------------------------------------------------------------------

-- Guarded so the file is safe to re-run: `RENAME COLUMN` has no IF EXISTS form.
-- `'receipt_product_names'::regclass` resolves through `search_path`, so this
-- names the same table the statements around it do.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_attribute
    WHERE attrelid = 'receipt_product_names'::regclass
      AND attname = 'budget_id'
      AND NOT attisdropped
  ) THEN
    EXECUTE 'ALTER TABLE receipt_product_names'
         || ' RENAME COLUMN budget_id TO owner_budget_id';
  END IF;
END $$;

-- A user-owned row has no budget, so the budget owner stops being mandatory.
-- The CHECK below is what keeps "nullable" from meaning "ownerless".
ALTER TABLE receipt_product_names ALTER COLUMN owner_budget_id DROP NOT NULL;

ALTER TABLE receipt_product_names
  ADD COLUMN IF NOT EXISTS owner_user_id uuid
    REFERENCES users(id) ON DELETE CASCADE;

-- The foreign key follows its column through the rename, so it only needs its
-- NAME brought in line with what it now points from.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'receipt_product_names'::regclass
      AND conname = 'receipt_product_names_budget_id_fkey'
  ) THEN
    EXECUTE 'ALTER TABLE receipt_product_names RENAME CONSTRAINT'
         || ' receipt_product_names_budget_id_fkey TO'
         || ' receipt_product_names_owner_budget_id_fkey';
  END IF;
END $$;

COMMENT ON COLUMN receipt_product_names.owner_budget_id IS
  'The budget that owns this remembered name; NULL when a person owns it. Renamed from budget_id in migration 135 (B5).';
COMMENT ON COLUMN receipt_product_names.owner_user_id IS
  'The person who owns this remembered name, read in every budget they open; NULL when a budget owns it (B4).';

-- ---------------------------------------------------------------------------
-- 2. Exactly one owner.
-- ---------------------------------------------------------------------------

ALTER TABLE receipt_product_names
  DROP CONSTRAINT IF EXISTS receipt_product_names_one_owner;
ALTER TABLE receipt_product_names
  ADD CONSTRAINT receipt_product_names_one_owner
  CHECK ((owner_user_id IS NULL) <> (owner_budget_id IS NULL));

-- ---------------------------------------------------------------------------
-- 3. The two keys, doubled - once per owner.
-- ---------------------------------------------------------------------------
--
-- Migration 133 keyed on the printed code and 134 added the (merchant,
-- abbreviation) key; each now exists once for a budget owner and once for a user
-- owner. NULLs compare as distinct in a UNIQUE index, so a user-owned row (whose
-- `owner_budget_id` is NULL) never collides on a budget constraint and a
-- budget-owned row never collides on a user constraint: each pair of constraints
-- only ever constrains the rows its own owner column identifies.
--
-- The two budget constraints already cover the renamed column (a constraint
-- follows its column through a rename), so they are only RENAMED here, which
-- keeps their indexes - and every row they already validate - in place. Their
-- old names said "the" unique key at a time when there was one owner.

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'receipt_product_names'::regclass
      AND conname = 'receipt_product_names_unique'
  ) THEN
    EXECUTE 'ALTER TABLE receipt_product_names RENAME CONSTRAINT'
         || ' receipt_product_names_unique TO'
         || ' receipt_product_names_budget_upc_unique';
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'receipt_product_names'::regclass
      AND conname = 'receipt_product_names_abbrev_unique'
  ) THEN
    EXECUTE 'ALTER TABLE receipt_product_names RENAME CONSTRAINT'
         || ' receipt_product_names_abbrev_unique TO'
         || ' receipt_product_names_budget_label_unique';
  END IF;
END $$;

-- The user-owned halves. Same two keys, same lookup shape: reads are
-- (owner_user_id, upc = ANY(...)) and
-- (owner_user_id, merchant_normalized, abbreviation = ANY(...)) for one receipt,
-- so these constraints are the indexes those reads use.
ALTER TABLE receipt_product_names
  DROP CONSTRAINT IF EXISTS receipt_product_names_user_upc_unique;
ALTER TABLE receipt_product_names
  ADD CONSTRAINT receipt_product_names_user_upc_unique
  UNIQUE (owner_user_id, upc);

ALTER TABLE receipt_product_names
  DROP CONSTRAINT IF EXISTS receipt_product_names_user_label_unique;
ALTER TABLE receipt_product_names
  ADD CONSTRAINT receipt_product_names_user_label_unique
  UNIQUE (owner_user_id, merchant_normalized, abbreviation);

COMMENT ON TABLE receipt_product_names IS
  'Display name for a product, owned by exactly one of a person (read in every budget they open) or a budget (read by every member), keyed on the printed product code and/or on (merchant, printed abbreviation). Name only: never product_canonical, quantity or unit (D3).';

-- ADD COLUMN and RENAME inherit table ownership and grants; re-asserted
-- (idempotent) so this migration is self-describing.
ALTER TABLE receipt_product_names OWNER TO db_owner;
GRANT SELECT, INSERT, UPDATE, DELETE ON receipt_product_names TO db_app;
