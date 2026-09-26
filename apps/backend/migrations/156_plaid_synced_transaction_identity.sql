-- Migration 156: keep who a bank transaction was with (R004, Compare Budget first occurrences)
--
-- Compare Budget lists charges seen only once in the last 90 days so the user
-- can decide whether they recur. Counting "once" needs a stable identity per
-- transaction, and the stored `description` is not one: it is Plaid's
-- merchant_name when present, else its raw `name`, which for a person-to-person
-- payment carries a reference number that differs on every payment ("Zelle
-- payment to JOHN SMITH Conf# 88213"). So the sync now also keeps the identity
-- fields Plaid already sends on every /transactions/sync row:
--
-- * merchant_name     Plaid's cleaned merchant, or NULL.
-- * counterparties    jsonb array of {name, type} only (type is Plaid's
--                     CounterpartyType: merchant, marketplace, payment_app,
--                     financial_institution, payment_terminal, income_source).
--                     Logos, websites and entity ids are deliberately not kept.
-- * payment_payee     payment_meta.payee (who an outgoing payment went to).
-- * payment_payer     payment_meta.payer (who an incoming payment came from).
-- * category_primary  personal_finance_category.primary, used to leave loan
--                     payments and own-account transfers out of the list.
-- * identity_captured TRUE for every row the sync writes from now on. It is
--                     the only way to tell a row stored before this migration
--                     (identity unknown, FALSE) from a row that genuinely has
--                     no name (identity known to be empty, TRUE). Pre-migration
--                     rows are never backfilled: Plaid does not re-send them.
--
-- `description` and `hash` are unchanged: the hash feeds recorded-transaction
-- dedup, so a change to either would re-surface already-recorded transactions.
--
-- plaid_synced_transactions is partitioned by month (migration 046). Columns
-- added to the partitioned parent propagate to every existing partition, and
-- partitions created later by fn_create_plaid_partition inherit them, so no
-- per-partition statement is needed. Adding a nullable column, or a NOT NULL
-- column with a constant default, is a catalog-only change in PostgreSQL 11+
-- (no table rewrite). Ownership and privileges are table-level and unchanged:
-- the table stays OWNER TO db_owner with its existing GRANT to db_app.
--
-- Idempotent: safe to re-run.

ALTER TABLE plaid_synced_transactions
  ADD COLUMN IF NOT EXISTS merchant_name text NULL,
  ADD COLUMN IF NOT EXISTS counterparties jsonb NULL,
  ADD COLUMN IF NOT EXISTS payment_payee text NULL,
  ADD COLUMN IF NOT EXISTS payment_payer text NULL,
  ADD COLUMN IF NOT EXISTS category_primary text NULL,
  ADD COLUMN IF NOT EXISTS identity_captured boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN plaid_synced_transactions.counterparties IS
  'Plaid counterparties as a jsonb array of {name, type}; NULL on rows stored before migration 156.';
COMMENT ON COLUMN plaid_synced_transactions.identity_captured IS
  'TRUE when the sync stored the identity columns for this row (migration 156 onward); FALSE marks a pre-migration row whose identity is unknown.';
