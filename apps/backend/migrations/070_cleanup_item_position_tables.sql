-- Migration: 070_cleanup_item_position_tables.sql
-- Description: Drop deprecated item-level position tables after data migration to schedule-level
--
-- Prerequisites:
--   - Migration 069_schedule_independent_positions.sql deployed
--   - Data migration script (migrate-schedule-positions.ts) has been run
--   - Production verified working with new schedule_resolved_positions/schedule_deleted_positions tables
--
-- This migration drops:
--   - item_resolved_positions (replaced by schedule_resolved_positions)
--   - item_deleted_positions (replaced by schedule_deleted_positions)

DROP TABLE IF EXISTS item_resolved_positions;
DROP TABLE IF EXISTS item_deleted_positions;
