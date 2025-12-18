-- Migration 056: Budget Likes
-- Adds support for users to like public budgets

-- =====================================================
-- 1. Add like_count column to budgets table
-- =====================================================

ALTER TABLE budgets ADD COLUMN IF NOT EXISTS like_count INTEGER NOT NULL DEFAULT 0;

COMMENT ON COLUMN budgets.like_count IS 'Denormalized count of likes for this budget. Updated by trigger on budget_likes table.';

-- =====================================================
-- 2. Create budget_likes table
-- =====================================================

CREATE TABLE budget_likes (
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  budget_id UUID NOT NULL REFERENCES budgets(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  PRIMARY KEY (user_id, budget_id)
);

ALTER TABLE budget_likes OWNER TO db_owner;
GRANT SELECT, INSERT, UPDATE, DELETE ON budget_likes TO db_app;

CREATE INDEX idx_budget_likes_budget ON budget_likes(budget_id);

COMMENT ON TABLE budget_likes IS 'Tracks which users have liked which public budgets. Users can only like public budgets they do not own.';

-- =====================================================
-- 3. Create trigger to update like_count
-- =====================================================

CREATE OR REPLACE FUNCTION fn_trigger_budget_like_count()
RETURNS TRIGGER AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    UPDATE budgets SET like_count = like_count + 1 WHERE id = NEW.budget_id;
  ELSIF TG_OP = 'DELETE' THEN
    UPDATE budgets SET like_count = GREATEST(like_count - 1, 0) WHERE id = OLD.budget_id;
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

ALTER FUNCTION fn_trigger_budget_like_count() OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_trigger_budget_like_count() TO db_app;

CREATE TRIGGER trg_budget_like_count
AFTER INSERT OR DELETE ON budget_likes
FOR EACH ROW EXECUTE FUNCTION fn_trigger_budget_like_count();
