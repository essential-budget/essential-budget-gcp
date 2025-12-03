-- ============================================================================
-- FUTURE-PROOFING: Configure Default Privileges
-- ============================================================================
-- Ensure that any FUTURE tables created by the migration runner automatically
-- grant permissions to the application user. This prevents this issue from recurring.
--
-- Migration Runner User: 000000000000-compute@developer
-- Application User: your-firebase-app@appspot
-- ============================================================================

ALTER DEFAULT PRIVILEGES FOR ROLE "000000000000-compute@developer"
IN SCHEMA public
GRANT ALL ON TABLES TO "your-firebase-app@appspot";

ALTER DEFAULT PRIVILEGES FOR ROLE "000000000000-compute@developer"
IN SCHEMA public
GRANT ALL ON SEQUENCES TO "your-firebase-app@appspot";

ALTER DEFAULT PRIVILEGES FOR ROLE "000000000000-compute@developer"
IN SCHEMA public
GRANT ALL ON FUNCTIONS TO "your-firebase-app@appspot";

-- ============================================================================
-- IMMEDIATE FIX: Grant permissions on existing tables
-- ============================================================================

-- Grant permissions on the partitioned parent tables
-- Postgres automatically propagates these to existing and future partitions
GRANT ALL PRIVILEGES ON TABLE item_event_changes TO "your-firebase-app@appspot";
GRANT ALL PRIVILEGES ON TABLE transactions TO "your-firebase-app@appspot";
GRANT ALL PRIVILEGES ON TABLE history TO "your-firebase-app@appspot";

-- Explicitly grant on active partitions just to be safe/thorough
GRANT ALL PRIVILEGES ON TABLE changes_active TO "your-firebase-app@appspot";
GRANT ALL PRIVILEGES ON TABLE changes_archived TO "your-firebase-app@appspot";

GRANT ALL PRIVILEGES ON TABLE transactions_active TO "your-firebase-app@appspot";
GRANT ALL PRIVILEGES ON TABLE transactions_archived TO "your-firebase-app@appspot";

GRANT ALL PRIVILEGES ON TABLE history_active TO "your-firebase-app@appspot";
GRANT ALL PRIVILEGES ON TABLE history_archived TO "your-firebase-app@appspot";
