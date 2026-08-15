-- Migration 139: what an account deletion takes, and what it leaves behind
-- (barcode identity milestone, slice C.3; requirement R15, decision B13).
--
-- B13 splits the product knowledge a person built into two halves that get
-- opposite answers, and the split is the whole point:
--
--   * THE PHOTOGRAPHS GO. Front-of-package images are the one item here
--     carrying real exposure - they are pictures taken with this person's
--     camera, filed under an object path that contains their user id - so they
--     are queued for deletion through the SAME `pending_storage_deletions`
--     outbox every other Storage delete path uses (migration 090), in the same
--     transaction as the account cascade. This is deliberately stricter than
--     the published policy requires.
--   * THE FACTS STAY, WITH NOBODY'S NAME ON THEM. That trade item
--     00040822346139 is called "Organic Black Beans" and that Publix prints
--     `GW ORG LS BLK BNS` for it are facts about a can and about a register.
--     They are not facts about a person, they were expensive to learn, and
--     they carry no personal text. They survive with the owner column cleared.
--
-- THE PRECEDENT IS THEMES AND ICONS, and this migration follows its shape
-- rather than inventing a second one. `user_themes.user_id` and
-- `icon_sets.creator_id` are both `ON DELETE SET NULL`: the published content
-- survives the account that made it, dissociated from its identity, while
-- `fn_cleanup_private_content_on_user_delete` deletes the private half in a
-- BEFORE DELETE trigger on `users` (migrations 006 and 107). Here the FOREIGN
-- KEY does the retaining and that same trigger function does the deleting, one
-- step further down the same road.
--
-- WHY THE FOREIGN KEY AND NOT THE TRIGGER, for the half that must SURVIVE.
-- A retention promise that lives in a trigger body is a promise one careless
-- `CREATE OR REPLACE` deletes: migration 107 rewrote that very function whole,
-- and any step added between 006 and 107 would have vanished without a word.
-- `ON DELETE SET NULL` cannot be dropped by rewriting a function, and it states
-- the promise where a reader of the schema will find it. The trigger is left
-- holding only the photographs, where the same accident would strand objects
-- (recoverable) rather than silently break a published retention promise.
--
-- WHAT IS NOT CHANGED. `receipt_product_names` (migration 135) still cascades:
-- a remembered display name IS a person's own text, migration 135 settled that
-- deliberately, and R15 is about product facts. Budget-owned rows still cascade
-- with their budget, which is migration 136's rule and is not an account
-- deletion question.

-- ---------------------------------------------------------------------------
-- 1. The marker: this row's owner was deleted, and it was kept on purpose.
-- ---------------------------------------------------------------------------
--
-- Without it, "no owner" would have two meanings - a row retained under B13,
-- and a row some future write bug left unreachable - and the CHECK migration
-- 136 added to refuse the second would have to be dropped to allow the first.
-- With it the two are distinguishable, the CHECK stays total (section 3), and
-- the retention promise is countable rather than inferred.

ALTER TABLE receipt_product_records
  ADD COLUMN IF NOT EXISTS dissociated_at timestamptz;
ALTER TABLE receipt_product_pairings
  ADD COLUMN IF NOT EXISTS dissociated_at timestamptz;

COMMENT ON COLUMN receipt_product_records.dissociated_at IS
  'When this row lost its owner to an account deletion and was retained anyway (B13). NULL for every owned row; set by fn_stamp_owner_dissociation the moment both owner columns go NULL.';
COMMENT ON COLUMN receipt_product_pairings.dissociated_at IS
  'When this row lost its owner to an account deletion and was retained anyway (B13). NULL for every owned row; set by fn_stamp_owner_dissociation the moment both owner columns go NULL.';

-- ---------------------------------------------------------------------------
-- 2. Losing your owner IS the dissociation - the table stamps it, not a caller.
-- ---------------------------------------------------------------------------
--
-- The stamp has to be set by whatever clears the owner, and what clears the
-- owner is a foreign key's referential action, which can only write one column.
-- So the table does it: a row that arrives at ownerless leaves this trigger
-- marked. That is what lets section 3's CHECK stay strict without any risk of
-- refusing an account deletion, which is the one outcome worse here than a
-- loosened constraint - a person who cannot delete their account.
--
-- Only ever set, never cleared and never overwritten: a row that came back
-- under an owner would be a different question, and no path in this milestone
-- does it. BEFORE UPDATE only, so an INSERT with no owner still fails the CHECK
-- exactly as migration 136 intended - a write bug is not a deletion.
--
-- One function for both tables: it names only the three columns they share.

CREATE OR REPLACE FUNCTION public.fn_stamp_owner_dissociation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.owner_user_id IS NULL
     AND NEW.owner_budget_id IS NULL
     AND NEW.dissociated_at IS NULL THEN
    NEW.dissociated_at := now();
  END IF;
  RETURN NEW;
END;
$$;

ALTER FUNCTION public.fn_stamp_owner_dissociation() OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION public.fn_stamp_owner_dissociation() TO db_app;

COMMENT ON FUNCTION public.fn_stamp_owner_dissociation() IS
  'Stamps dissociated_at the moment a row''s last owner column goes NULL, so the retention state of B13 is a property the table maintains rather than something every caller must remember.';

DROP TRIGGER IF EXISTS trg_stamp_dissociation_on_product_record
  ON receipt_product_records;
CREATE TRIGGER trg_stamp_dissociation_on_product_record
  BEFORE UPDATE ON receipt_product_records
  FOR EACH ROW EXECUTE FUNCTION public.fn_stamp_owner_dissociation();

DROP TRIGGER IF EXISTS trg_stamp_dissociation_on_product_pairing
  ON receipt_product_pairings;
CREATE TRIGGER trg_stamp_dissociation_on_product_pairing
  BEFORE UPDATE ON receipt_product_pairings
  FOR EACH ROW EXECUTE FUNCTION public.fn_stamp_owner_dissociation();

-- ---------------------------------------------------------------------------
-- 3. Exactly one owner, or none and retained - and nothing else.
-- ---------------------------------------------------------------------------
--
-- Migration 136's CHECK read `(owner_user_id IS NULL) <> (owner_budget_id IS
-- NULL)`, which refuses a row owned by both (whose correction is this?) AND a
-- row owned by neither (unreachable). B13 makes the second case legitimate, but
-- only ever as the RESULT of a deletion, so the constraint gains that case
-- rather than dropping it: an owned row still has exactly one owner, and an
-- ownerless row must carry its stamp. Verified against every existing row by
-- being added here (none is dissociated yet, so every one takes the first arm).

ALTER TABLE receipt_product_records
  DROP CONSTRAINT IF EXISTS receipt_product_records_one_owner;
ALTER TABLE receipt_product_records
  ADD CONSTRAINT receipt_product_records_one_owner
  CHECK (
    CASE
      WHEN dissociated_at IS NULL
        THEN (owner_user_id IS NULL) <> (owner_budget_id IS NULL)
      ELSE owner_user_id IS NULL AND owner_budget_id IS NULL
    END
  );

ALTER TABLE receipt_product_pairings
  DROP CONSTRAINT IF EXISTS receipt_product_pairings_one_owner;
ALTER TABLE receipt_product_pairings
  ADD CONSTRAINT receipt_product_pairings_one_owner
  CHECK (
    CASE
      WHEN dissociated_at IS NULL
        THEN (owner_user_id IS NULL) <> (owner_budget_id IS NULL)
      ELSE owner_user_id IS NULL AND owner_budget_id IS NULL
    END
  );

-- ---------------------------------------------------------------------------
-- 4. The facts survive the person (R15).
-- ---------------------------------------------------------------------------
--
-- Migration 136 gave `owner_user_id` `ON DELETE CASCADE`, deferring this
-- question to this slice in its own header. SET NULL is the answer, and it is
-- the whole of the answer for the record: no code runs, so no code can fail to
-- run.
--
-- The pairing follows it, and needs its own clause to do so. Its foreign key is
-- COMPOSITE - `(owner_user_id, gtin)` referencing the record's own
-- `(owner_user_id, gtin)` - so clearing the record's owner is an update to a
-- referenced KEY, not a delete, and the default `NO ACTION` refuses it: proved
-- against a live database before this migration was written, where the account
-- delete failed with `violates foreign key constraint
-- receipt_product_pairings_user_record_fkey`. ON UPDATE CASCADE carries the
-- pairing to the same ownerless state in the same statement, where its own
-- foreign key stops constraining it (a composite key containing a NULL imposes
-- nothing under MATCH SIMPLE, which is exactly what migration 137's header says
-- keeps a budget-owned pairing checked against budget-owned records).
--
-- The budget halves of both keys are deliberately untouched: a budget is
-- deleted, never dissociated, and CASCADE is migration 136's answer for it.

ALTER TABLE receipt_product_records
  DROP CONSTRAINT IF EXISTS receipt_product_records_owner_user_id_fkey;
ALTER TABLE receipt_product_records
  ADD CONSTRAINT receipt_product_records_owner_user_id_fkey
  FOREIGN KEY (owner_user_id) REFERENCES users(id) ON DELETE SET NULL;

ALTER TABLE receipt_product_pairings
  DROP CONSTRAINT IF EXISTS receipt_product_pairings_user_record_fkey;
ALTER TABLE receipt_product_pairings
  ADD CONSTRAINT receipt_product_pairings_user_record_fkey
  FOREIGN KEY (owner_user_id, gtin)
  REFERENCES receipt_product_records (owner_user_id, gtin)
  ON DELETE CASCADE ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- 5. The photographs go, through the outbox everything else goes through.
-- ---------------------------------------------------------------------------
--
-- Read before rewriting: the body below is migration 107's, unchanged, with one
-- step added ahead of it. The three steps it already had are load-bearing and
-- none of them moves.
--
-- WHY THE NEW STEP GOES FIRST. It reads `photo_object_path` out of the record
-- rows, and step 2 deletes the budgets this person solely owns, which cascades
-- budget-owned records away. Running first means the query sees every row that
-- could name one of this person's objects, so the enqueue does not depend on
-- which budgets happened to survive.
--
-- WHY A PREFIX AND NOT AN OWNER. The object path is
-- `products/{pgUserId}/{gtin}.jpg` (slice C.2, `productPhotoPaths`), derived
-- from the PERSON because a photo belongs to whoever took it (B6). A household
-- member's budget-owned record points at the SAME object rather than a copy, so
-- selecting by owner would leave that row naming an object this deletion is
-- about to remove. Selecting by prefix reaches every row that names one of this
-- person's photographs, whoever owns the row, which is also why the clear in
-- the second statement is scoped the same way: the fact survives, the photo
-- does not, and no surviving row is left pointing at a deleted object. A user
-- id is a UUID, so it contains no LIKE metacharacter, but `starts_with` says
-- prefix rather than pattern and cannot be read as one.
--
-- THE THUMBNAIL IS DERIVED, because only the full-size path is stored. The
-- `_thumb.jpg` convention is `productPhotoPaths`' in
-- `apps/backend/src/services/receipt-image.service.ts`, and this is the second
-- place it is written; the C.3 integration test derives both paths from THAT
-- function and asserts both are queued here, so the two cannot drift silently.
--
-- ON CONFLICT DO NOTHING matches `enqueueStorageDeletions`: the outbox is keyed
-- on the path, so a path already queued by any other delete path is a no-op
-- rather than a failed account deletion.
--
-- No RAISE NOTICE: this is a runtime trigger.

CREATE OR REPLACE FUNCTION public.fn_cleanup_private_content_on_user_delete()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  v_photo_prefix text := 'products/' || OLD.id::text || '/';
BEGIN
  -- Queue this person's front-of-package photographs for deletion from Storage,
  -- in the SAME transaction as the account cascade (R15, B13). The drain cron
  -- removes each queue row only once Storage confirms the object is gone.
  INSERT INTO pending_storage_deletions (object_path)
  SELECT object_path
  FROM (
    SELECT r.photo_object_path AS object_path
    FROM receipt_product_records r
    WHERE starts_with(r.photo_object_path, v_photo_prefix)
    UNION
    SELECT regexp_replace(r.photo_object_path, '\.jpg$', '_thumb.jpg')
    FROM receipt_product_records r
    WHERE starts_with(r.photo_object_path, v_photo_prefix)
  ) queued
  ON CONFLICT (object_path) DO NOTHING;

  -- The facts keep everything except the photo they can no longer point at.
  UPDATE receipt_product_records
  SET photo_object_path = NULL,
      photo_provenance = NULL
  WHERE starts_with(photo_object_path, v_photo_prefix);

  -- Delete budgets where this user is the ONLY owner
  -- This must happen BEFORE the user is deleted (while budget_access still has their rows)
  -- The cascade will automatically delete all child data (accounts, categories, flows, etc.)
  DELETE FROM budgets
  WHERE id IN (
    SELECT ba.budget_id
    FROM budget_access ba
    WHERE ba.shared_with_user_id = OLD.id
      AND ba.permission = 'owner'
      AND NOT EXISTS (
        -- Check if there are any OTHER owners
        SELECT 1 FROM budget_access ba2
        WHERE ba2.budget_id = ba.budget_id
          AND ba2.permission = 'owner'
          AND ba2.shared_with_user_id != OLD.id
      )
  );

  -- Delete private (unpublished) themes that would now be orphaned
  DELETE FROM user_themes
  WHERE user_id = OLD.id AND is_public = FALSE;

  -- Delete private (unpublished) icon sets that would now be orphaned
  DELETE FROM icon_sets
  WHERE creator_id = OLD.id AND is_public = FALSE;

  RETURN OLD;
END;
$$;

ALTER FUNCTION public.fn_cleanup_private_content_on_user_delete() OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION public.fn_cleanup_private_content_on_user_delete() TO db_app;

COMMENT ON FUNCTION public.fn_cleanup_private_content_on_user_delete() IS
'Cleanup trigger that runs BEFORE user deletion. Queues this person''s product photographs into pending_storage_deletions and clears every record row that pointed at one (R15, B13), then deletes: budgets where the user is the sole owner (cascades to all child data), private (unpublished) themes, private (unpublished) icon sets. Shared budgets with other owners are preserved (user access removed via FK cascade). Product FACTS are not touched here: they are retained, dissociated, by the foreign keys in migration 139.';

-- ADD COLUMN inherits table ownership and grants; re-asserted (idempotent) so
-- this migration is self-describing.
ALTER TABLE receipt_product_records OWNER TO db_owner;
GRANT SELECT, INSERT, UPDATE, DELETE ON receipt_product_records TO db_app;
ALTER TABLE receipt_product_pairings OWNER TO db_owner;
GRANT SELECT, INSERT, UPDATE, DELETE ON receipt_product_pairings TO db_app;
