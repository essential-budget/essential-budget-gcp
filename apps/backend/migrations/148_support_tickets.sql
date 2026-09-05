-- Migration 148: support tickets A1 - the store and the staff identity
-- (milestone docs/plans/2026-09-05-support-tickets-a1-milestone.md, R1 to R3,
-- decisions S1 and S2, Amendment A1 #1 and #3; spec §4 of
-- docs/plans/2026-08-17-support-tickets-a1-design.md; ground truth §1, §3, §4
-- of docs/plans/2026-09-05-support-tickets-a1-ground-truth.md;
-- docs/core-platform/features/support-tickets/README.md).
--
-- WHY 148. Migrations 143 and 144 shipped this schema with PRs #594 and #599,
-- their application code was rebased out of main, and migration 145 dropped
-- every object they had created (145's header explains why the filenames are
-- dead and why the re-landing takes a new number). This file lays the schema
-- again, corrected by the milestone: no change to `v_users` (S2), the role
-- check on the staff guard (Amendment A1 #3), the `object_path` enqueue shape
-- (ground truth §4). Migration 145 is not edited.
--
-- WHAT IT LAYS DOWN, IN ORDER.
--
--   1. `users.is_staff boolean NOT NULL DEFAULT false`. Backend-only: it is read
--      by the `requireStaff` middleware with its own per-request SELECT and it
--      never enters `v_users`, the shared `User` type or any login payload
--      (S2). Nothing in this file touches the view.
--   2. `staff_audit_log`: who made whom staff, when, and why. It survives the
--      deletion of the target account (`target_user_id ... ON DELETE SET NULL`,
--      `target_email` kept), because an audit trail that vanished with its
--      subject would not be one. `db_app` may only SELECT it.
--   3. `fn_guard_users_is_staff()` + `trg_users_is_staff_guard`, BEFORE INSERT
--      OR UPDATE OF is_staff ON users. `db_app` holds table-wide INSERT and
--      UPDATE on `users`, so "set only through fn_set_staff" needs a control,
--      not a convention. The spec's control was a transaction-local setting
--      the function set before its UPDATE; the slice-plan review showed that
--      any role can satisfy it with one `set_config` call, so the guard now
--      checks the ROLE: it raises unless
--      `pg_has_role(current_user, 'db_owner', 'MEMBER')`. The runtime role
--      `db_app` is not a member of `db_owner` and cannot become one, so a
--      direct `UPDATE users SET is_staff` from the application fails whatever
--      settings it carries; an operator connected as a `db_owner` member (the
--      migration runner, Cloud SQL Studio after `SET ROLE db_owner`, a
--      superuser) passes. The guard fires on every UPDATE that names the
--      column, changed or not: the application has no legitimate reason to
--      write it at all. It also fires on INSERT, and there it raises only
--      when the new row would be BORN staff (`NEW.is_staff IS TRUE`): a
--      guard on UPDATE alone leaves a second door, since an
--      `INSERT ... is_staff = true`, a `MERGE ... WHEN NOT MATCHED` or a
--      `COPY` from the application role would mint a staff account with no
--      audit row (the A.2 review's finding). Ordinary sign-up
--      (`fn_create_user`, the column's default of false) is untouched.
--   4. `fn_set_staff(p_email, p_is_staff, p_set_by, p_reason)`: the ONE way to
--      flip the flag. Modeled on fn_grant_promotional_credits (124): validates
--      with RAISE EXCEPTION, matches the email case-insensitively, serialises
--      concurrent calls for one email under an advisory transaction lock,
--      writes the `users` UPDATE and the audit INSERT in the caller's
--      transaction. It is SECURITY INVOKER on purpose: the UPDATE inside it
--      runs as the caller, so the guard trigger still applies and only a
--      `db_owner` member can succeed even if EXECUTE were ever granted too
--      widely. Its EXECUTE privilege is REVOKED from PUBLIC and from `db_app`
--      (new functions are EXECUTE-to-PUBLIC by default, and the local role
--      setup grants EXECUTE ON FUNCTIONS to `db_app` by default privilege, so
--      a missing GRANT would not be enough). The backend never calls it; an
--      operator does (docs/admin/staff-access.md, written with slice D.1).
--   5. The four support tables, exactly as spec §4 lays them out: CHECK
--      constraints rather than enums (repo pattern), every child cascading
--      from `users` or `support_tickets`, and two deliberate `ON DELETE SET
--      NULL`s (`support_messages.author_user_id`,
--      `support_ticket_events.actor_user_id`) so a departed staff member's
--      replies and actions stay in the customers' threads (R3). The member
--      lists of the CHECKs are the shared enums of `packages/shared`
--      `schemas/support/enums.ts` and `packages/admin-shared`
--      `TicketEventKindSchema`; the integration test holds them in step.
--   6. `trg_support_attachments_storage_delete`, AFTER DELETE ON
--      support_attachments: enqueues the row's `gcs_path` into
--      `pending_storage_deletions` (the durable outbox of migration 090, the
--      `ON CONFLICT (object_path) DO NOTHING` shape of 139), so an account
--      deletion or a ticket deletion removes the Storage object as well as the
--      row. The existing drain job does the removal.
--   7. `notifications_type_check` restated in FULL (never a partial list: the
--      2026-05-07 incident and 145's reminder) plus `support_reply`. Only the
--      CHECK member lands in A1; the in-app row and the shared enum member
--      land with A2, which owns mobile (Amendment A1 #1).
--   8. Ownership and grants: every object `OWNER TO db_owner`; CRUD to `db_app`
--      on the four support tables, SELECT only on `staff_audit_log`, all inside
--      the `pg_roles` guard (the types pipeline builds a scratch database where
--      infrastructure roles may be absent).
--
-- Deletion: `fn_delete_user` (031) is `DELETE FROM users` and is NOT changed;
-- every table here cascades from `users(id)` directly or through
-- `support_tickets`. `closed_at` is laid now for the later retention job.
--
-- Idempotent: ADD COLUMN IF NOT EXISTS, CREATE TABLE IF NOT EXISTS, CREATE
-- INDEX IF NOT EXISTS, CREATE OR REPLACE FUNCTION, DROP TRIGGER IF EXISTS +
-- CREATE TRIGGER, the constraint dropped-and-re-added in one DO block, grants
-- restated. Applying the file twice is a no-op the second time; the
-- integration test does exactly that.

-- ---------------------------------------------------------------------------
-- 1. users.is_staff
-- ---------------------------------------------------------------------------

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS is_staff boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN users.is_staff IS
  'Support desk staff flag (migration 148). Backend-only: read per request by the requireStaff middleware, never exposed through v_users, the shared User type or any login payload. Changed only by fn_set_staff; the trg_users_is_staff_guard trigger rejects any other UPDATE, and any INSERT of a row born staff, unless the current role is a db_owner member.';

-- ---------------------------------------------------------------------------
-- 2. staff_audit_log
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS staff_audit_log (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  target_user_id  uuid NULL REFERENCES users(id) ON DELETE SET NULL,
  target_email    text NOT NULL,
  is_staff        boolean NOT NULL,
  set_by          text NOT NULL,
  reason          text NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE staff_audit_log OWNER TO db_owner;

COMMENT ON TABLE staff_audit_log IS
  'Every change to users.is_staff, written by fn_set_staff in the same transaction as the change: the target (id nulled if the account is later deleted; email kept), the new value, who set it and why. Append-only; db_app may only SELECT.';

-- ---------------------------------------------------------------------------
-- 3. The is_staff guard: a role check, not a setting.
-- ---------------------------------------------------------------------------
--
-- No RAISE NOTICE: this is a runtime trigger.

CREATE OR REPLACE FUNCTION public.fn_guard_users_is_staff()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  -- An INSERT that takes the column's default (false) is ordinary sign-up
  -- (fn_create_user) and is not a change to the flag. Only a row born staff
  -- is; an UPDATE that names the column always is, changed or not.
  IF TG_OP = 'INSERT' AND NEW.is_staff IS NOT TRUE THEN
    RETURN NEW;
  END IF;

  IF NOT pg_has_role(current_user, 'db_owner', 'MEMBER') THEN
    RAISE EXCEPTION
      'users.is_staff may only be changed by a db_owner member through fn_set_staff (current role: %)',
      current_user
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;

ALTER FUNCTION public.fn_guard_users_is_staff() OWNER TO db_owner;

COMMENT ON FUNCTION public.fn_guard_users_is_staff() IS
  'BEFORE INSERT OR UPDATE OF is_staff ON users. On UPDATE always, and on INSERT when the new row is born staff (NEW.is_staff IS TRUE), raises unless the current role is a member of db_owner (Amendment A1 #3 of the support tickets A1 milestone): the runtime role db_app is not, so a direct UPDATE or a staff INSERT from the application fails whatever transaction settings it carries; an INSERT with the default false (ordinary sign-up) passes for any role; fn_set_staff run by an operator as db_owner passes.';

DROP TRIGGER IF EXISTS trg_users_is_staff_guard ON users;

CREATE TRIGGER trg_users_is_staff_guard
  BEFORE INSERT OR UPDATE OF is_staff ON users
  FOR EACH ROW
  EXECUTE FUNCTION public.fn_guard_users_is_staff();

-- ---------------------------------------------------------------------------
-- 4. fn_set_staff: the one way to flip the flag.
-- ---------------------------------------------------------------------------
--
--   SELECT * FROM fn_set_staff('casey@example.com', true, 'weston', 'joins the support desk');
--
-- Returns the user's id, stored email and new flag. Every call writes an audit
-- row, including a call that sets the value the row already had: the audit
-- records the decision, not the delta.

CREATE OR REPLACE FUNCTION public.fn_set_staff(
  p_email    text,
  p_is_staff boolean,
  p_set_by   text,
  p_reason   text
)
RETURNS TABLE(user_id uuid, email text, is_staff boolean)
LANGUAGE plpgsql
AS $$
DECLARE
  v_user_id uuid;
  v_email   text;
BEGIN
  IF p_email IS NULL OR btrim(p_email) = '' THEN
    RAISE EXCEPTION 'An email is required';
  END IF;

  IF p_is_staff IS NULL THEN
    RAISE EXCEPTION 'is_staff must be true or false';
  END IF;

  IF p_set_by IS NULL OR btrim(p_set_by) = '' THEN
    RAISE EXCEPTION 'A set-by identifier is required for the audit trail';
  END IF;

  IF p_reason IS NULL OR btrim(p_reason) = '' THEN
    RAISE EXCEPTION 'A reason is required for the audit trail';
  END IF;

  -- Serialise concurrent changes for one email so two operators cannot
  -- interleave the UPDATE and the audit INSERT. Same idiom as 124 and 035.
  PERFORM pg_advisory_xact_lock(hashtext('staff_change_' || lower(btrim(p_email))));

  SELECT u.id, u.email INTO v_user_id, v_email
  FROM users u
  WHERE lower(u.email) = lower(btrim(p_email));

  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'User not found with email: %', p_email;
  END IF;

  -- The guard trigger fires here and passes because the caller is a db_owner
  -- member (the function is SECURITY INVOKER; see the header).
  UPDATE users u
  SET is_staff = p_is_staff
  WHERE u.id = v_user_id;

  INSERT INTO staff_audit_log (target_user_id, target_email, is_staff, set_by, reason)
  VALUES (v_user_id, v_email, p_is_staff, btrim(p_set_by), btrim(p_reason));

  RETURN QUERY SELECT v_user_id, v_email, p_is_staff;
END;
$$;

COMMENT ON FUNCTION public.fn_set_staff(text, boolean, text, text) IS
  'Grant or revoke support desk staff status by email (case-insensitive) and record it in staff_audit_log, in one transaction under an advisory lock on the email. Raises on an unknown email or a blank email, set-by or reason. SECURITY INVOKER and executable only by db_owner members: EXECUTE is revoked from PUBLIC and db_app, and the is_staff guard trigger checks the caller''s role. Run by an operator (docs/admin/staff-access.md), never by the backend.';

ALTER FUNCTION public.fn_set_staff(text, boolean, text, text) OWNER TO db_owner;
REVOKE ALL ON FUNCTION public.fn_set_staff(text, boolean, text, text) FROM PUBLIC;

-- ---------------------------------------------------------------------------
-- 5. The support tables (spec §4).
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS support_tickets (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id           uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  category          text NOT NULL
                    CHECK (category IN ('bug', 'account', 'payment', 'feature_request', 'question', 'feedback')),
  status            text NOT NULL DEFAULT 'open'
                    CHECK (status IN ('open', 'pending', 'solved', 'closed')),
  -- The first 120 characters of the opening message, derived by the server;
  -- staff may edit it.
  subject           text NOT NULL,
  -- What the person typed as their name, at most 80 characters (Zod).
  provided_name     text NULL,
  -- The context capsule (SupportContextSchema, spec §5), built server-side.
  context           jsonb NOT NULL,
  source            text NOT NULL DEFAULT 'modal'
                    CHECK (source IN ('modal', 'email')),
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  first_response_at timestamptz NULL,
  solved_at         timestamptz NULL,
  closed_at         timestamptz NULL
);

ALTER TABLE support_tickets OWNER TO db_owner;

COMMENT ON TABLE support_tickets IS
  'A support ticket opened by a signed-in user (migration 148). Owned by user_id; the opening message is the first support_messages row. status: open -> pending (staff replied) -> solved -> closed; a user reply on pending/solved reopens, a reply on closed is refused. context is the server-built capsule of spec §5.';

CREATE INDEX IF NOT EXISTS idx_support_tickets_user_id
  ON support_tickets (user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_support_tickets_status
  ON support_tickets (status, created_at);

CREATE TABLE IF NOT EXISTS support_messages (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_id      uuid NOT NULL REFERENCES support_tickets(id) ON DELETE CASCADE,
  -- SET NULL, not CASCADE: a departed staff member's replies must stay in
  -- customers' threads. User-authored messages still vanish with the ticket
  -- (ticket_id CASCADE).
  author_user_id uuid NULL REFERENCES users(id) ON DELETE SET NULL,
  author_role    text NOT NULL CHECK (author_role IN ('user', 'staff')),
  visibility     text NOT NULL DEFAULT 'public' CHECK (visibility IN ('public', 'internal')),
  -- At most 5000 characters (Zod).
  body           text NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE support_messages OWNER TO db_owner;

COMMENT ON TABLE support_messages IS
  'The messages of a ticket, oldest first (migration 148). visibility internal is a staff note the user never sees: user-side reads filter visibility = public in SQL. author_user_id is SET NULL when the author''s account is deleted so a departed staff member''s replies stay in the thread.';

CREATE INDEX IF NOT EXISTS idx_support_messages_ticket
  ON support_messages (ticket_id, created_at);

CREATE TABLE IF NOT EXISTS support_attachments (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  -- NULL while staged (uploaded, not yet bound to a ticket or message).
  ticket_id  uuid NULL REFERENCES support_tickets(id) ON DELETE CASCADE,
  message_id uuid NULL REFERENCES support_messages(id) ON DELETE CASCADE,
  -- support/{user_id}/{id}.{ext}, derived SERVER-SIDE from the row id; the
  -- client never supplies or sees a path, only the attachment id.
  gcs_path   text NOT NULL UNIQUE,
  mime       text NOT NULL,
  size_bytes integer NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 1500000),
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE support_attachments OWNER TO db_owner;

COMMENT ON TABLE support_attachments IS
  'An image attached to a ticket (migration 148). Created staged (ticket_id NULL) by POST /api/support/attachments and bound when the ticket or message is created. gcs_path is server-derived and never leaves the backend; the object streams through the API. Deleting a row enqueues gcs_path into pending_storage_deletions (trg_support_attachments_storage_delete).';

CREATE INDEX IF NOT EXISTS idx_support_attachments_user_staged
  ON support_attachments (user_id, created_at)
  WHERE ticket_id IS NULL;

CREATE TABLE IF NOT EXISTS support_ticket_events (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_id     uuid NOT NULL REFERENCES support_tickets(id) ON DELETE CASCADE,
  actor_user_id uuid NULL REFERENCES users(id) ON DELETE SET NULL,
  kind          text NOT NULL
                CHECK (kind IN ('created', 'status_changed', 'category_changed', 'subject_changed',
                                'viewed_by_staff', 'message_added', 'email_sent')),
  -- {from,to} | {emailId, idempotencyKey, ok, error?} | {messageId}
  data          jsonb NULL,
  created_at    timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE support_ticket_events OWNER TO db_owner;

COMMENT ON TABLE support_ticket_events IS
  'What happened to a ticket and who did it (migration 148): creation, status/category/subject changes ({from,to}), a staff read (viewed_by_staff), a message (messageId), an outbound email ({emailId, idempotencyKey, ok, error?}). actor_user_id is SET NULL when the actor''s account is deleted.';

CREATE INDEX IF NOT EXISTS idx_support_ticket_events_ticket
  ON support_ticket_events (ticket_id, created_at);

-- ---------------------------------------------------------------------------
-- 6. Deleting an attachment row queues its Storage object for deletion.
-- ---------------------------------------------------------------------------
--
-- No RAISE NOTICE: this is a runtime trigger. The INSERT runs as the role
-- that deleted the row (db_app at runtime, the owner under fn_delete_user),
-- and both hold INSERT on pending_storage_deletions (090).

CREATE OR REPLACE FUNCTION public.fn_enqueue_support_attachment_deletion()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  INSERT INTO pending_storage_deletions (object_path)
  VALUES (OLD.gcs_path)
  ON CONFLICT (object_path) DO NOTHING;
  RETURN OLD;
END;
$$;

ALTER FUNCTION public.fn_enqueue_support_attachment_deletion() OWNER TO db_owner;

COMMENT ON FUNCTION public.fn_enqueue_support_attachment_deletion() IS
  'AFTER DELETE ON support_attachments: enqueues the row''s gcs_path into pending_storage_deletions (ON CONFLICT DO NOTHING) so the Storage object is removed by the drain job whether the row went with its ticket or with the whole account.';

DROP TRIGGER IF EXISTS trg_support_attachments_storage_delete ON support_attachments;

CREATE TRIGGER trg_support_attachments_storage_delete
  AFTER DELETE ON support_attachments
  FOR EACH ROW
  EXECUTE FUNCTION public.fn_enqueue_support_attachment_deletion();

-- ---------------------------------------------------------------------------
-- 7. notifications.type gains support_reply. The FULL list is restated.
-- ---------------------------------------------------------------------------
--
-- REMINDER from the 2026-05-07 incident: a notification type NOT in this
-- constraint fails silently at insert when the caller swallows errors. The
-- full member list is restated (never a partial list). The list below is
-- migration 145's verbatim, plus 'support_reply'. 'app_update' stays absent:
-- it is a client-side-only type that is never persisted to this table.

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
      -- Support desk: a staff member replied publicly on the user's ticket.
      -- The CHECK member lands with A1 (migration 148); the row is inserted
      -- from A2 on, when the mobile app can render it (Amendment A1 #1).
      'support_reply',
      -- Catch-all for ad-hoc system notices
      'system'
    ));
END $$;

-- ---------------------------------------------------------------------------
-- 8. Grants, guarded on the role existing.
-- ---------------------------------------------------------------------------
--
-- staff_audit_log is SELECT-only for db_app; the REVOKE is not decorative:
-- where db_owner's default privileges grant CRUD on new tables to db_app
-- (the local and scratch role setup), the table was created with INSERT,
-- UPDATE and DELETE already granted. fn_set_staff loses EXECUTE for the
-- same reason (default privileges grant EXECUTE ON FUNCTIONS to db_app).

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'db_app') THEN
    GRANT SELECT ON staff_audit_log TO db_app;
    REVOKE INSERT, UPDATE, DELETE ON staff_audit_log FROM db_app;

    GRANT SELECT, INSERT, UPDATE, DELETE ON support_tickets TO db_app;
    GRANT SELECT, INSERT, UPDATE, DELETE ON support_messages TO db_app;
    GRANT SELECT, INSERT, UPDATE, DELETE ON support_attachments TO db_app;
    GRANT SELECT, INSERT, UPDATE, DELETE ON support_ticket_events TO db_app;

    GRANT EXECUTE ON FUNCTION public.fn_guard_users_is_staff() TO db_app;
    GRANT EXECUTE ON FUNCTION public.fn_enqueue_support_attachment_deletion() TO db_app;

    REVOKE ALL ON FUNCTION public.fn_set_staff(text, boolean, text, text) FROM db_app;
  END IF;
END $$;
