-- Migration: 024_themes_and_icon_sets.sql
-- Description: Create themes and icon sets tables for AI theme generation feature
--              Consolidated from migrations 024, 025, and 026
-- Author: Claude Code
-- Date: 2025-12-08

-- =====================================================
-- Add username column to users table (for attribution)
-- =====================================================

ALTER TABLE users ADD COLUMN IF NOT EXISTS username TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS idx_users_username_lower
  ON users(LOWER(username)) WHERE username IS NOT NULL;

-- Username format: starts with letter, 3-30 chars, alphanumeric + underscore only
ALTER TABLE users ADD CONSTRAINT chk_users_username_format
  CHECK (username IS NULL OR username ~ '^[a-zA-Z][a-zA-Z0-9_]{2,29}$');

-- =====================================================
-- Icon Sets (separate from themes)
-- =====================================================

CREATE TABLE icon_sets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  creator_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,

  name TEXT NOT NULL,
  description TEXT,
  icon_style TEXT,  -- e.g., "playful round", "minimal line"

  -- Line thickness for generated icons
  line_thickness VARCHAR(10) DEFAULT 'thick' NOT NULL
    CHECK (line_thickness IN ('thin', 'medium', 'thick')),

  -- Publishing
  is_public BOOLEAN DEFAULT FALSE,

  -- Forking chain (for publishing customized sets)
  parent_set_id UUID REFERENCES icon_sets(id) ON DELETE SET NULL,

  -- Stats (denormalized for fast sorting)
  copy_count INTEGER DEFAULT 0,
  like_count INTEGER DEFAULT 0,

  -- Versioning for client-side caching
  version INTEGER DEFAULT 1,
  icons_updated_at TIMESTAMPTZ DEFAULT NOW(),

  -- Timestamps
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE icon_sets OWNER TO db_owner;
GRANT SELECT, INSERT, UPDATE, DELETE ON icon_sets TO db_app;

CREATE INDEX idx_icon_sets_creator ON icon_sets(creator_id);
CREATE INDEX idx_icon_sets_public_popular ON icon_sets(copy_count DESC, like_count DESC)
  WHERE is_public = TRUE;
CREATE INDEX idx_icon_sets_public_recent ON icon_sets(created_at DESC)
  WHERE is_public = TRUE;

-- =====================================================
-- Icon Set Items (base icons in a set)
-- =====================================================

CREATE TABLE icon_set_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  icon_set_id UUID NOT NULL REFERENCES icon_sets(id) ON DELETE CASCADE,

  key TEXT NOT NULL,           -- e.g., "grocery", "transport"
  name TEXT NOT NULL,          -- e.g., "Grocery", "Transport"
  description VARCHAR(300) NOT NULL,   -- For AI regeneration (max 300 chars)

  svg TEXT,                    -- NULL if not yet generated
  source TEXT CHECK (source IN ('ai-generated', 'uploaded')),
  status TEXT DEFAULT 'pending' CHECK (status IN ('pending', 'generating', 'generated', 'failed')),
  error_message TEXT,

  sort_order INTEGER NOT NULL DEFAULT 0,

  -- Moderation tracking
  text_moderated_at TIMESTAMPTZ,      -- When text prompt passed moderation
  moderated_at TIMESTAMPTZ,           -- When generated image passed moderation
  moderated_ai_prompt TEXT,           -- The moderated AI prompt (name + description)

  created_at TIMESTAMPTZ DEFAULT NOW(),
  generated_at TIMESTAMPTZ,

  UNIQUE(icon_set_id, key)
);

ALTER TABLE icon_set_items OWNER TO db_owner;
GRANT SELECT, INSERT, UPDATE, DELETE ON icon_set_items TO db_app;

COMMENT ON COLUMN icon_set_items.text_moderated_at IS
  'Timestamp when the AI prompt text passed content moderation. NULL for uploaded or legacy icons.';
COMMENT ON COLUMN icon_set_items.moderated_at IS
  'Timestamp when the generated image passed Google Vision AI content moderation. NULL for uploaded or legacy icons.';
COMMENT ON COLUMN icon_set_items.moderated_ai_prompt IS
  'The moderated AI prompt (concatenation of name + description) used for icon generation';

-- COVERING INDEX: All columns needed by fn_get_effective_icons (except svg - too large for btree)
-- Enables index-only scans, avoiding table heap access for most queries
CREATE INDEX idx_icon_set_items_covering ON icon_set_items(icon_set_id)
  INCLUDE (key, name, description, source, status, sort_order);

-- =====================================================
-- User Icon Overrides (SPARSE - only stores differences)
-- =====================================================

CREATE TABLE user_icon_overrides (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  icon_set_id UUID NOT NULL REFERENCES icon_sets(id) ON DELETE CASCADE,

  -- For overrides: reference to base icon
  -- For additions: NULL
  base_icon_id UUID REFERENCES icon_set_items(id) ON DELETE CASCADE,

  -- Key (matches base for overrides, unique for additions)
  key TEXT NOT NULL,

  -- Override values (NULL = use base value)
  name TEXT,
  description VARCHAR(300),   -- Max 300 chars
  svg TEXT,
  source TEXT CHECK (source IN ('ai-generated', 'uploaded')),

  -- Flags
  is_hidden BOOLEAN DEFAULT FALSE,  -- Hide this icon from the set
  is_addition BOOLEAN DEFAULT FALSE, -- New icon (not in base set)

  sort_order INTEGER,  -- Override sort order

  -- Moderation tracking
  text_moderated_at TIMESTAMPTZ,      -- When text prompt passed moderation
  moderated_at TIMESTAMPTZ,           -- When generated image passed moderation
  moderated_ai_prompt TEXT,           -- The moderated AI prompt (name + description)

  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE user_icon_overrides OWNER TO db_owner;
GRANT SELECT, INSERT, UPDATE, DELETE ON user_icon_overrides TO db_app;

COMMENT ON COLUMN user_icon_overrides.text_moderated_at IS
  'Timestamp when the AI prompt text passed content moderation. NULL for uploaded or legacy icons.';
COMMENT ON COLUMN user_icon_overrides.moderated_at IS
  'Timestamp when the generated image passed Google Vision AI content moderation. NULL for uploaded or legacy icons.';
COMMENT ON COLUMN user_icon_overrides.moderated_ai_prompt IS
  'The moderated AI prompt (concatenation of name + description) used for icon generation';

-- COVERING INDEX: All columns needed by fn_get_effective_icons
-- Enables index-only scans for override lookups
CREATE INDEX idx_user_overrides_covering ON user_icon_overrides(user_id, icon_set_id, is_addition, is_hidden)
  INCLUDE (base_icon_id, key, name, description, svg, source, sort_order);

-- For JOIN with base icons (overrides only)
CREATE INDEX idx_user_overrides_join ON user_icon_overrides(base_icon_id, user_id)
  WHERE is_addition = FALSE;

-- Prevent duplicate overrides
CREATE UNIQUE INDEX idx_user_overrides_unique_override
  ON user_icon_overrides(user_id, icon_set_id, base_icon_id)
  WHERE base_icon_id IS NOT NULL;

-- Prevent duplicate addition keys
CREATE UNIQUE INDEX idx_user_overrides_unique_addition
  ON user_icon_overrides(user_id, icon_set_id, key)
  WHERE is_addition = TRUE;

-- =====================================================
-- User Icon Set Cache State (for version tracking)
-- =====================================================

CREATE TABLE user_icon_set_cache_state (
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  icon_set_id UUID NOT NULL REFERENCES icon_sets(id) ON DELETE CASCADE,
  overrides_version INTEGER DEFAULT 0,
  overrides_updated_at TIMESTAMPTZ DEFAULT NOW(),
  PRIMARY KEY (user_id, icon_set_id)
);

ALTER TABLE user_icon_set_cache_state OWNER TO db_owner;
GRANT SELECT, INSERT, UPDATE, DELETE ON user_icon_set_cache_state TO db_app;

-- =====================================================
-- User Themes (references icon sets, doesn't copy)
-- =====================================================

CREATE TABLE user_themes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,

  -- Display info
  name TEXT NOT NULL,
  description TEXT,

  -- Reference to icon set (NOT a copy!)
  icon_set_id UUID REFERENCES icon_sets(id) ON DELETE SET NULL,

  -- Theme data (colors, typography, spacing, etc.)
  theme_data JSONB NOT NULL,

  -- Generation prompts (preserved for regeneration)
  prompts JSONB,

  -- Metadata
  is_ai_generated BOOLEAN NOT NULL DEFAULT FALSE,
  is_public BOOLEAN NOT NULL DEFAULT FALSE,
  is_template BOOLEAN DEFAULT FALSE,
  copied_from_id UUID REFERENCES user_themes(id) ON DELETE SET NULL,

  -- Stats (denormalized for fast sorting)
  copy_count INTEGER DEFAULT 0,
  like_count INTEGER DEFAULT 0,

  -- Versioning for client-side caching
  version INTEGER DEFAULT 1,
  data_updated_at TIMESTAMPTZ DEFAULT NOW(),

  -- Timestamps
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE user_themes OWNER TO db_owner;
GRANT SELECT, INSERT, UPDATE, DELETE ON user_themes TO db_app;

CREATE INDEX idx_user_themes_user_id ON user_themes(user_id);
CREATE INDEX idx_user_themes_icon_set ON user_themes(icon_set_id);
CREATE INDEX idx_user_themes_public_popular ON user_themes(copy_count DESC, like_count DESC)
  WHERE is_public = TRUE;
CREATE INDEX idx_user_themes_public_recent ON user_themes(created_at DESC)
  WHERE is_public = TRUE;
CREATE INDEX idx_user_themes_templates ON user_themes(is_template)
  WHERE is_template = TRUE;

-- Full-text search
CREATE INDEX idx_user_themes_search ON user_themes
  USING GIN (to_tsvector('english', name || ' ' || COALESCE(description, '')))
  WHERE is_public = TRUE;

-- =====================================================
-- Theme Backgrounds
-- =====================================================

CREATE TABLE theme_backgrounds (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  theme_id UUID NOT NULL REFERENCES user_themes(id) ON DELETE CASCADE,

  image_type TEXT NOT NULL CHECK (image_type IN ('header', 'tab_bar')),
  variant TEXT NOT NULL CHECK (variant IN ('light', 'dark')),

  image_data TEXT NOT NULL,  -- Base64, max 50KB
  description TEXT,

  is_uploaded BOOLEAN NOT NULL DEFAULT FALSE,
  status TEXT NOT NULL DEFAULT 'generated'
    CHECK (status IN ('pending', 'generating', 'generated', 'failed')),
  error_message TEXT,

  created_at TIMESTAMPTZ DEFAULT NOW(),
  generated_at TIMESTAMPTZ,

  UNIQUE (theme_id, image_type, variant)
);

ALTER TABLE theme_backgrounds OWNER TO db_owner;
GRANT SELECT, INSERT, UPDATE, DELETE ON theme_backgrounds TO db_app;

CREATE INDEX idx_theme_backgrounds_theme ON theme_backgrounds(theme_id);

-- =====================================================
-- User Theme List State (for list caching)
-- =====================================================

CREATE TABLE user_theme_list_state (
  user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  list_version INTEGER DEFAULT 1,
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE user_theme_list_state OWNER TO db_owner;
GRANT SELECT, INSERT, UPDATE, DELETE ON user_theme_list_state TO db_app;

-- =====================================================
-- Likes Tables
-- =====================================================

CREATE TABLE theme_likes (
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  theme_id UUID NOT NULL REFERENCES user_themes(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  PRIMARY KEY (user_id, theme_id)
);

ALTER TABLE theme_likes OWNER TO db_owner;
GRANT SELECT, INSERT, UPDATE, DELETE ON theme_likes TO db_app;

CREATE TABLE icon_set_likes (
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  icon_set_id UUID NOT NULL REFERENCES icon_sets(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  PRIMARY KEY (user_id, icon_set_id)
);

ALTER TABLE icon_set_likes OWNER TO db_owner;
GRANT SELECT, INSERT, UPDATE, DELETE ON icon_set_likes TO db_app;

CREATE INDEX idx_theme_likes_theme ON theme_likes(theme_id);
CREATE INDEX idx_icon_set_likes_set ON icon_set_likes(icon_set_id);

-- =====================================================
-- Add theme_id and icon_set_id to budgets
-- =====================================================

ALTER TABLE budgets ADD COLUMN IF NOT EXISTS theme_id UUID
  REFERENCES user_themes(id) ON DELETE SET NULL;

ALTER TABLE budgets ADD COLUMN IF NOT EXISTS icon_set_id UUID
  REFERENCES icon_sets(id) ON DELETE SET NULL;

CREATE INDEX idx_budgets_icon_set_id ON budgets(icon_set_id) WHERE icon_set_id IS NOT NULL;

GRANT SELECT, INSERT, UPDATE, DELETE ON budgets TO db_app;

-- =====================================================
-- Icon Set Version Triggers
-- =====================================================

-- Increment version when base icons change
CREATE OR REPLACE FUNCTION fn_trigger_icon_set_version()
RETURNS TRIGGER AS $$
BEGIN
  UPDATE icon_sets
  SET version = version + 1, icons_updated_at = NOW(), updated_at = NOW()
  WHERE id = COALESCE(NEW.icon_set_id, OLD.icon_set_id);
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

ALTER FUNCTION fn_trigger_icon_set_version() OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_trigger_icon_set_version() TO db_app;

CREATE TRIGGER trg_icon_set_items_version
AFTER INSERT OR UPDATE OR DELETE ON icon_set_items
FOR EACH ROW EXECUTE FUNCTION fn_trigger_icon_set_version();

-- Update user's override version when they modify
CREATE OR REPLACE FUNCTION fn_trigger_user_override_version()
RETURNS TRIGGER AS $$
DECLARE
  v_icon_set_id UUID;
  v_user_id UUID;
BEGIN
  v_icon_set_id := COALESCE(NEW.icon_set_id, OLD.icon_set_id);
  v_user_id := COALESCE(NEW.user_id, OLD.user_id);

  INSERT INTO user_icon_set_cache_state (user_id, icon_set_id, overrides_version, overrides_updated_at)
  VALUES (v_user_id, v_icon_set_id, 1, NOW())
  ON CONFLICT (user_id, icon_set_id)
  DO UPDATE SET
    overrides_version = user_icon_set_cache_state.overrides_version + 1,
    overrides_updated_at = NOW();

  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

ALTER FUNCTION fn_trigger_user_override_version() OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_trigger_user_override_version() TO db_app;

CREATE TRIGGER trg_user_overrides_version
AFTER INSERT OR UPDATE OR DELETE ON user_icon_overrides
FOR EACH ROW EXECUTE FUNCTION fn_trigger_user_override_version();

-- =====================================================
-- Theme Version Triggers
-- =====================================================

CREATE OR REPLACE FUNCTION fn_trigger_theme_version()
RETURNS TRIGGER AS $$
BEGIN
  NEW.version := OLD.version + 1;
  NEW.data_updated_at := NOW();
  NEW.updated_at := NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

ALTER FUNCTION fn_trigger_theme_version() OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_trigger_theme_version() TO db_app;

CREATE TRIGGER trg_theme_version
BEFORE UPDATE OF theme_data, name, description, icon_set_id ON user_themes
FOR EACH ROW EXECUTE FUNCTION fn_trigger_theme_version();

-- Increment theme version when backgrounds change
CREATE OR REPLACE FUNCTION fn_trigger_theme_background_version()
RETURNS TRIGGER AS $$
BEGIN
  UPDATE user_themes
  SET version = version + 1, data_updated_at = NOW(), updated_at = NOW()
  WHERE id = COALESCE(NEW.theme_id, OLD.theme_id);
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

ALTER FUNCTION fn_trigger_theme_background_version() OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_trigger_theme_background_version() TO db_app;

CREATE TRIGGER trg_theme_background_version
AFTER INSERT OR UPDATE OR DELETE ON theme_backgrounds
FOR EACH ROW EXECUTE FUNCTION fn_trigger_theme_background_version();

-- Update theme list version when user's themes change
CREATE OR REPLACE FUNCTION fn_trigger_theme_list_version()
RETURNS TRIGGER AS $$
DECLARE
  v_user_id UUID;
BEGIN
  v_user_id := COALESCE(NEW.user_id, OLD.user_id);

  INSERT INTO user_theme_list_state (user_id, list_version, updated_at)
  VALUES (v_user_id, 1, NOW())
  ON CONFLICT (user_id)
  DO UPDATE SET
    list_version = user_theme_list_state.list_version + 1,
    updated_at = NOW();

  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

ALTER FUNCTION fn_trigger_theme_list_version() OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_trigger_theme_list_version() TO db_app;

CREATE TRIGGER trg_theme_list_version
AFTER INSERT OR DELETE ON user_themes
FOR EACH ROW EXECUTE FUNCTION fn_trigger_theme_list_version();

-- =====================================================
-- Like Count Triggers
-- =====================================================

CREATE OR REPLACE FUNCTION fn_trigger_theme_like_count()
RETURNS TRIGGER AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    UPDATE user_themes SET like_count = like_count + 1 WHERE id = NEW.theme_id;
  ELSIF TG_OP = 'DELETE' THEN
    UPDATE user_themes SET like_count = like_count - 1 WHERE id = OLD.theme_id;
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

ALTER FUNCTION fn_trigger_theme_like_count() OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_trigger_theme_like_count() TO db_app;

CREATE TRIGGER trg_theme_like_count
AFTER INSERT OR DELETE ON theme_likes
FOR EACH ROW EXECUTE FUNCTION fn_trigger_theme_like_count();

CREATE OR REPLACE FUNCTION fn_trigger_icon_set_like_count()
RETURNS TRIGGER AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    UPDATE icon_sets SET like_count = like_count + 1 WHERE id = NEW.icon_set_id;
  ELSIF TG_OP = 'DELETE' THEN
    UPDATE icon_sets SET like_count = like_count - 1 WHERE id = OLD.icon_set_id;
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

ALTER FUNCTION fn_trigger_icon_set_like_count() OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_trigger_icon_set_like_count() TO db_app;

CREATE TRIGGER trg_icon_set_like_count
AFTER INSERT OR DELETE ON icon_set_likes
FOR EACH ROW EXECUTE FUNCTION fn_trigger_icon_set_like_count();

-- =====================================================
-- Get Effective Icons (merges base + overrides)
-- =====================================================

CREATE OR REPLACE FUNCTION fn_get_effective_icons(
  p_user_id UUID,
  p_icon_set_id UUID
)
RETURNS TABLE (
  key TEXT,
  name TEXT,
  description TEXT,
  svg TEXT,
  source TEXT,
  status TEXT,
  sort_order INTEGER,
  is_override BOOLEAN,
  is_addition BOOLEAN,
  base_icon_id UUID,
  override_id UUID,
  text_moderated_at TIMESTAMPTZ,
  moderated_at TIMESTAMPTZ,
  moderated_ai_prompt TEXT
) AS $$
BEGIN
  RETURN QUERY
  WITH base_icons AS (
    SELECT
      b.id,
      b.key,
      b.name,
      b.description::TEXT as description,
      b.svg,
      b.source,
      b.status,
      b.sort_order,
      b.text_moderated_at,
      b.moderated_at,
      b.moderated_ai_prompt
    FROM icon_set_items b
    WHERE b.icon_set_id = p_icon_set_id
  ),
  user_overrides AS (
    SELECT
      o.id,
      o.base_icon_id,
      o.key,
      o.name,
      o.description::TEXT as description,
      o.svg,
      o.source,
      o.sort_order,
      o.is_hidden,
      o.text_moderated_at,
      o.moderated_at,
      o.moderated_ai_prompt
    FROM user_icon_overrides o
    WHERE o.user_id = p_user_id
      AND o.icon_set_id = p_icon_set_id
      AND o.is_addition = FALSE
  )
  -- Base icons with potential overrides (hidden ones excluded)
  SELECT
    b.key,
    COALESCE(o.name, b.name) as name,
    COALESCE(o.description, b.description) as description,
    COALESCE(o.svg, b.svg) as svg,
    COALESCE(o.source, b.source) as source,
    b.status,
    COALESCE(o.sort_order, b.sort_order) as sort_order,
    (o.id IS NOT NULL) as is_override,
    FALSE as is_addition,
    b.id as base_icon_id,
    o.id as override_id,
    COALESCE(o.text_moderated_at, b.text_moderated_at) as text_moderated_at,
    COALESCE(o.moderated_at, b.moderated_at) as moderated_at,
    COALESCE(o.moderated_ai_prompt, b.moderated_ai_prompt) as moderated_ai_prompt
  FROM base_icons b
  LEFT JOIN user_overrides o ON o.base_icon_id = b.id
  WHERE COALESCE(o.is_hidden, FALSE) = FALSE

  UNION ALL

  -- User additions
  SELECT
    a.key,
    a.name,
    a.description::TEXT as description,
    a.svg,
    a.source,
    'generated' as status,
    a.sort_order,
    FALSE as is_override,
    TRUE as is_addition,
    NULL::UUID as base_icon_id,
    a.id as override_id,
    a.text_moderated_at,
    a.moderated_at,
    a.moderated_ai_prompt
  FROM user_icon_overrides a
  WHERE a.user_id = p_user_id
    AND a.icon_set_id = p_icon_set_id
    AND a.is_addition = TRUE
    AND a.is_hidden = FALSE

  ORDER BY sort_order NULLS LAST, key;
END;
$$ LANGUAGE plpgsql STABLE;

ALTER FUNCTION fn_get_effective_icons(UUID, UUID) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_get_effective_icons(UUID, UUID) TO db_app;

-- =====================================================
-- Version Check Functions (for caching)
-- =====================================================

CREATE OR REPLACE FUNCTION fn_get_icon_set_version(
  p_user_id UUID,
  p_icon_set_id UUID
)
RETURNS TABLE (
  base_version INTEGER,
  user_version INTEGER,
  cache_key TEXT
) AS $$
DECLARE
  v_base_version INTEGER;
  v_user_version INTEGER;
BEGIN
  SELECT version INTO v_base_version
  FROM icon_sets WHERE id = p_icon_set_id;

  SELECT COALESCE(overrides_version, 0) INTO v_user_version
  FROM user_icon_set_cache_state
  WHERE user_id = p_user_id AND icon_set_id = p_icon_set_id;

  v_user_version := COALESCE(v_user_version, 0);

  RETURN QUERY SELECT
    v_base_version,
    v_user_version,
    p_icon_set_id || ':' || v_base_version || ':' || v_user_version;
END;
$$ LANGUAGE plpgsql STABLE;

ALTER FUNCTION fn_get_icon_set_version(UUID, UUID) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_get_icon_set_version(UUID, UUID) TO db_app;

CREATE OR REPLACE FUNCTION fn_get_theme_version(
  p_user_id UUID,
  p_theme_id UUID
)
RETURNS TABLE (
  theme_version INTEGER,
  icon_set_id UUID,
  icon_set_version INTEGER,
  user_overrides_version INTEGER,
  cache_key TEXT
) AS $$
DECLARE
  v_theme user_themes%ROWTYPE;
  v_icon_set_version INTEGER := 0;
  v_user_overrides_version INTEGER := 0;
BEGIN
  SELECT * INTO v_theme
  FROM user_themes
  WHERE id = p_theme_id
    AND (user_id = p_user_id OR is_public = TRUE);

  IF NOT FOUND THEN
    RETURN;
  END IF;

  IF v_theme.icon_set_id IS NOT NULL THEN
    SELECT version INTO v_icon_set_version
    FROM icon_sets WHERE id = v_theme.icon_set_id;

    SELECT COALESCE(overrides_version, 0) INTO v_user_overrides_version
    FROM user_icon_set_cache_state
    WHERE user_id = p_user_id AND icon_set_id = v_theme.icon_set_id;
  END IF;

  RETURN QUERY SELECT
    v_theme.version,
    v_theme.icon_set_id,
    v_icon_set_version,
    COALESCE(v_user_overrides_version, 0),
    p_theme_id || ':' || v_theme.version || ':' ||
    COALESCE(v_theme.icon_set_id::TEXT, 'none') || ':' ||
    v_icon_set_version || ':' || COALESCE(v_user_overrides_version, 0);
END;
$$ LANGUAGE plpgsql STABLE;

ALTER FUNCTION fn_get_theme_version(UUID, UUID) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_get_theme_version(UUID, UUID) TO db_app;

CREATE OR REPLACE FUNCTION fn_get_theme_list_version(p_user_id UUID)
RETURNS TABLE (list_version INTEGER, cache_key TEXT) AS $$
BEGIN
  RETURN QUERY
  SELECT
    COALESCE(s.list_version, 0),
    p_user_id || ':themes:' || COALESCE(s.list_version, 0)
  FROM user_theme_list_state s
  WHERE s.user_id = p_user_id;

  IF NOT FOUND THEN
    RETURN QUERY SELECT 0, p_user_id || ':themes:0';
  END IF;
END;
$$ LANGUAGE plpgsql STABLE;

ALTER FUNCTION fn_get_theme_list_version(UUID) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_get_theme_list_version(UUID) TO db_app;

-- =====================================================
-- Search Functions
-- =====================================================

CREATE OR REPLACE FUNCTION fn_search_public_themes(
  p_query TEXT DEFAULT NULL,
  p_sort_by TEXT DEFAULT 'popular',
  p_limit INTEGER DEFAULT 20,
  p_offset INTEGER DEFAULT 0
)
RETURNS TABLE (
  id UUID,
  name TEXT,
  description TEXT,
  icon_set_id UUID,
  icon_set_name TEXT,
  creator_id UUID,
  creator_username TEXT,
  copy_count INTEGER,
  like_count INTEGER,
  created_at TIMESTAMPTZ
) AS $$
BEGIN
  RETURN QUERY
  SELECT
    t.id,
    t.name,
    t.description,
    t.icon_set_id,
    s.name as icon_set_name,
    t.user_id as creator_id,
    u.username as creator_username,
    t.copy_count,
    t.like_count,
    t.created_at
  FROM user_themes t
  JOIN users u ON u.id = t.user_id
  LEFT JOIN icon_sets s ON s.id = t.icon_set_id
  WHERE t.is_public = TRUE
    AND (p_query IS NULL OR
         t.name ILIKE '%' || p_query || '%' OR
         t.description ILIKE '%' || p_query || '%')
  ORDER BY
    CASE WHEN p_sort_by = 'popular' THEN t.copy_count + t.like_count END DESC NULLS LAST,
    CASE WHEN p_sort_by = 'copies' THEN t.copy_count END DESC NULLS LAST,
    CASE WHEN p_sort_by = 'likes' THEN t.like_count END DESC NULLS LAST,
    CASE WHEN p_sort_by = 'recent' THEN t.created_at END DESC NULLS LAST,
    t.created_at DESC
  LIMIT p_limit
  OFFSET p_offset;
END;
$$ LANGUAGE plpgsql STABLE;

ALTER FUNCTION fn_search_public_themes(TEXT, TEXT, INTEGER, INTEGER) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_search_public_themes(TEXT, TEXT, INTEGER, INTEGER) TO db_app;

CREATE OR REPLACE FUNCTION fn_search_public_icon_sets(
  p_query TEXT DEFAULT NULL,
  p_sort_by TEXT DEFAULT 'popular',
  p_limit INTEGER DEFAULT 20,
  p_offset INTEGER DEFAULT 0
)
RETURNS TABLE (
  id UUID,
  name TEXT,
  description TEXT,
  icon_style TEXT,
  icon_count BIGINT,
  creator_id UUID,
  creator_username TEXT,
  copy_count INTEGER,
  like_count INTEGER,
  created_at TIMESTAMPTZ
) AS $$
BEGIN
  RETURN QUERY
  SELECT
    s.id,
    s.name,
    s.description,
    s.icon_style,
    (SELECT COUNT(*) FROM icon_set_items i WHERE i.icon_set_id = s.id AND i.svg IS NOT NULL) as icon_count,
    s.creator_id,
    u.username as creator_username,
    s.copy_count,
    s.like_count,
    s.created_at
  FROM icon_sets s
  JOIN users u ON u.id = s.creator_id
  WHERE s.is_public = TRUE
    AND (p_query IS NULL OR
         s.name ILIKE '%' || p_query || '%' OR
         s.description ILIKE '%' || p_query || '%' OR
         s.icon_style ILIKE '%' || p_query || '%')
  ORDER BY
    CASE WHEN p_sort_by = 'popular' THEN s.copy_count + s.like_count END DESC NULLS LAST,
    CASE WHEN p_sort_by = 'copies' THEN s.copy_count END DESC NULLS LAST,
    CASE WHEN p_sort_by = 'likes' THEN s.like_count END DESC NULLS LAST,
    CASE WHEN p_sort_by = 'recent' THEN s.created_at END DESC NULLS LAST,
    s.created_at DESC
  LIMIT p_limit
  OFFSET p_offset;
END;
$$ LANGUAGE plpgsql STABLE;

ALTER FUNCTION fn_search_public_icon_sets(TEXT, TEXT, INTEGER, INTEGER) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_search_public_icon_sets(TEXT, TEXT, INTEGER, INTEGER) TO db_app;

-- =====================================================
-- Icon Set Selector (for theme creation dropdown)
-- =====================================================

CREATE OR REPLACE FUNCTION fn_get_icon_sets_for_selection(
  p_user_id UUID,
  p_query TEXT DEFAULT NULL,
  p_sort_by TEXT DEFAULT 'popular'
)
RETURNS TABLE (
  id UUID,
  name TEXT,
  description TEXT,
  icon_style TEXT,
  icon_count BIGINT,
  creator_username TEXT,
  copy_count INTEGER,
  like_count INTEGER,
  is_mine BOOLEAN,
  is_liked BOOLEAN
) AS $$
BEGIN
  RETURN QUERY
  -- User's own sets (public and private)
  SELECT
    s.id,
    s.name,
    s.description,
    s.icon_style,
    (SELECT COUNT(*) FROM icon_set_items i WHERE i.icon_set_id = s.id) as icon_count,
    u.username as creator_username,
    s.copy_count,
    s.like_count,
    TRUE as is_mine,
    FALSE as is_liked
  FROM icon_sets s
  JOIN users u ON u.id = s.creator_id
  WHERE s.creator_id = p_user_id
    AND (p_query IS NULL OR s.name ILIKE '%' || p_query || '%')

  UNION ALL

  -- Public sets from others
  SELECT
    s.id,
    s.name,
    s.description,
    s.icon_style,
    (SELECT COUNT(*) FROM icon_set_items i WHERE i.icon_set_id = s.id AND i.svg IS NOT NULL) as icon_count,
    u.username as creator_username,
    s.copy_count,
    s.like_count,
    FALSE as is_mine,
    EXISTS(SELECT 1 FROM icon_set_likes l WHERE l.icon_set_id = s.id AND l.user_id = p_user_id) as is_liked
  FROM icon_sets s
  JOIN users u ON u.id = s.creator_id
  WHERE s.is_public = TRUE
    AND s.creator_id != p_user_id
    AND (p_query IS NULL OR s.name ILIKE '%' || p_query || '%')

  ORDER BY
    is_mine DESC,
    CASE WHEN p_sort_by = 'popular' THEN copy_count + like_count END DESC NULLS LAST,
    CASE WHEN p_sort_by = 'copies' THEN copy_count END DESC NULLS LAST,
    CASE WHEN p_sort_by = 'likes' THEN like_count END DESC NULLS LAST,
    name ASC;
END;
$$ LANGUAGE plpgsql STABLE;

ALTER FUNCTION fn_get_icon_sets_for_selection(UUID, TEXT, TEXT) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_get_icon_sets_for_selection(UUID, TEXT, TEXT) TO db_app;

-- =====================================================
-- Copy Functions
-- =====================================================

CREATE OR REPLACE FUNCTION fn_copy_theme(
  p_user_id UUID,
  p_theme_id UUID
) RETURNS UUID AS $$
DECLARE
  v_new_theme_id UUID;
  v_source_theme user_themes%ROWTYPE;
BEGIN
  SELECT * INTO v_source_theme
  FROM user_themes WHERE id = p_theme_id AND is_public = TRUE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Theme not found or not public';
  END IF;

  -- Create copy (references same icon set, no icon duplication!)
  INSERT INTO user_themes (
    user_id, name, description, icon_set_id, theme_data,
    prompts, is_ai_generated, copied_from_id
  )
  VALUES (
    p_user_id,
    v_source_theme.name || ' (Copy)',
    v_source_theme.description,
    v_source_theme.icon_set_id,  -- Reference, not copy!
    v_source_theme.theme_data,
    v_source_theme.prompts,
    v_source_theme.is_ai_generated,
    p_theme_id
  )
  RETURNING id INTO v_new_theme_id;

  -- Copy AI-generated backgrounds only
  INSERT INTO theme_backgrounds (theme_id, image_type, variant, image_data, description, is_uploaded)
  SELECT v_new_theme_id, image_type, variant, image_data, description, FALSE
  FROM theme_backgrounds
  WHERE theme_id = p_theme_id AND is_uploaded = FALSE;

  -- Increment copy count on source
  UPDATE user_themes SET copy_count = copy_count + 1 WHERE id = p_theme_id;

  RETURN v_new_theme_id;
END;
$$ LANGUAGE plpgsql;

ALTER FUNCTION fn_copy_theme(UUID, UUID) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_copy_theme(UUID, UUID) TO db_app;

-- When user "uses" an icon set, just increment copy count
-- No actual copying happens - they reference the original
CREATE OR REPLACE FUNCTION fn_use_icon_set(
  p_user_id UUID,
  p_icon_set_id UUID
) RETURNS VOID AS $$
BEGIN
  -- Just increment copy count (user references original)
  UPDATE icon_sets SET copy_count = copy_count + 1
  WHERE id = p_icon_set_id AND is_public = TRUE;
END;
$$ LANGUAGE plpgsql;

ALTER FUNCTION fn_use_icon_set(UUID, UUID) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_use_icon_set(UUID, UUID) TO db_app;

-- Publish a customized icon set (creates a new complete set with moderation checks)
CREATE OR REPLACE FUNCTION fn_publish_icon_set(
  p_user_id UUID,
  p_icon_set_id UUID,
  p_new_name TEXT
) RETURNS UUID AS $$
DECLARE
  v_new_set_id UUID;
  v_unmoderated_count INTEGER;
BEGIN
  -- Check for AI-generated icons without moderation
  SELECT COUNT(*) INTO v_unmoderated_count
  FROM fn_get_effective_icons(p_user_id, p_icon_set_id)
  WHERE svg IS NOT NULL
    AND source = 'ai-generated'
    AND (moderated_ai_prompt IS NULL OR moderated_at IS NULL);

  IF v_unmoderated_count > 0 THEN
    RAISE EXCEPTION 'Cannot publish: % icon(s) have not been moderated', v_unmoderated_count;
  END IF;

  -- Create new icon set marked as public
  INSERT INTO icon_sets (creator_id, name, parent_set_id, is_public)
  SELECT p_user_id, p_new_name, p_icon_set_id, TRUE
  FROM icon_sets WHERE id = p_icon_set_id
  RETURNING id INTO v_new_set_id;

  -- Copy effective icons using current name/description (which were moderated)
  INSERT INTO icon_set_items (
    icon_set_id, key, name, description, svg, source, status, sort_order,
    text_moderated_at, moderated_at, moderated_ai_prompt
  )
  SELECT
    v_new_set_id,
    key,
    name,
    description,
    svg,
    source,
    status,
    sort_order,
    text_moderated_at,
    moderated_at,
    moderated_ai_prompt
  FROM fn_get_effective_icons(p_user_id, p_icon_set_id)
  WHERE svg IS NOT NULL
    AND source = 'ai-generated'
    AND moderated_ai_prompt IS NOT NULL
    AND moderated_at IS NOT NULL;

  RETURN v_new_set_id;
END;
$$ LANGUAGE plpgsql;

ALTER FUNCTION fn_publish_icon_set(UUID, UUID, TEXT) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_publish_icon_set(UUID, UUID, TEXT) TO db_app;

-- =====================================================
-- Updated_at Triggers (reuse existing trigger function)
-- =====================================================

CREATE TRIGGER trg_icon_sets_updated_at
BEFORE UPDATE ON icon_sets
FOR EACH ROW EXECUTE FUNCTION fn_trigger_update_updated_at();

CREATE TRIGGER trg_user_icon_overrides_updated_at
BEFORE UPDATE ON user_icon_overrides
FOR EACH ROW EXECUTE FUNCTION fn_trigger_update_updated_at();

CREATE TRIGGER trg_user_themes_updated_at
BEFORE UPDATE ON user_themes
FOR EACH ROW EXECUTE FUNCTION fn_trigger_update_updated_at();

-- =====================================================
-- UNIFIED AI USAGE TRACKING
-- =====================================================

-- Add usage_type column to distinguish text vs image generation
ALTER TABLE ai_usage ADD COLUMN IF NOT EXISTS usage_type TEXT
  DEFAULT 'text'
  CHECK (usage_type IN ('text', 'image'));

-- Add image_count for tracking number of images generated per request
ALTER TABLE ai_usage ADD COLUMN IF NOT EXISTS image_count INTEGER DEFAULT 0;

-- Index for filtering by usage type
CREATE INDEX IF NOT EXISTS idx_ai_usage_usage_type ON ai_usage(usage_type);

-- Update materialized view to include new columns
DROP MATERIALIZED VIEW IF EXISTS ai_usage_monthly;

CREATE MATERIALIZED VIEW ai_usage_monthly AS
SELECT
  user_id,
  date_trunc('month', created_at) AS month,
  COUNT(*) AS request_count,
  SUM(total_tokens) AS total_tokens,
  SUM(prompt_tokens) AS prompt_tokens,
  SUM(completion_tokens) AS completion_tokens,
  SUM(cached_tokens) AS cached_tokens,
  SUM(total_cost_cents) AS total_cost_cents,
  AVG(response_time_ms) AS avg_response_time_ms,
  COUNT(*) FILTER (WHERE cache_hit = true) AS cache_hits,
  COUNT(*) FILTER (WHERE cache_hit = false) AS cache_misses,
  -- Breakdown by usage type
  COUNT(*) FILTER (WHERE usage_type = 'text') AS text_requests,
  COUNT(*) FILTER (WHERE usage_type = 'image') AS image_requests,
  SUM(image_count) AS total_images_generated,
  SUM(total_cost_cents) FILTER (WHERE usage_type = 'text') AS text_cost_cents,
  SUM(total_cost_cents) FILTER (WHERE usage_type = 'image') AS image_cost_cents,
  MAX(created_at) AS last_request_at
FROM ai_usage
GROUP BY user_id, date_trunc('month', created_at);

-- Recreate unique index for fast lookups
CREATE UNIQUE INDEX idx_ai_usage_monthly_user_month ON ai_usage_monthly(user_id, month);

-- Set ownership and permissions for materialized view
ALTER MATERIALIZED VIEW ai_usage_monthly OWNER TO db_owner;
GRANT SELECT ON ai_usage_monthly TO db_app;

-- Function for unified monthly budget check
CREATE OR REPLACE FUNCTION fn_check_monthly_ai_budget(
  p_user_id UUID,
  p_limit_cents NUMERIC(10,5)
)
RETURNS TABLE (
  allowed BOOLEAN,
  used_cents NUMERIC(10,5),
  limit_cents NUMERIC(10,5),
  remaining_cents NUMERIC(10,5),
  text_cost_cents NUMERIC(10,5),
  image_cost_cents NUMERIC(10,5),
  request_count BIGINT,
  image_count BIGINT
) AS $$
DECLARE
  v_start_of_month TIMESTAMPTZ;
  v_used_cents NUMERIC(10,5);
  v_text_cost NUMERIC(10,5);
  v_image_cost NUMERIC(10,5);
  v_request_count BIGINT;
  v_image_count BIGINT;
BEGIN
  -- Get start of current month
  v_start_of_month := date_trunc('month', NOW());

  -- Get current month's usage
  SELECT
    COALESCE(SUM(au.total_cost_cents), 0),
    COALESCE(SUM(au.total_cost_cents) FILTER (WHERE au.usage_type = 'text'), 0),
    COALESCE(SUM(au.total_cost_cents) FILTER (WHERE au.usage_type = 'image'), 0),
    COUNT(*),
    COALESCE(SUM(au.image_count), 0)
  INTO v_used_cents, v_text_cost, v_image_cost, v_request_count, v_image_count
  FROM ai_usage au
  WHERE au.user_id = p_user_id
    AND au.created_at >= v_start_of_month;

  RETURN QUERY SELECT
    v_used_cents < p_limit_cents,
    v_used_cents,
    p_limit_cents,
    GREATEST(0, p_limit_cents - v_used_cents),
    v_text_cost,
    v_image_cost,
    v_request_count,
    v_image_count;
END;
$$ LANGUAGE plpgsql STABLE;

ALTER FUNCTION fn_check_monthly_ai_budget(UUID, NUMERIC) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_check_monthly_ai_budget(UUID, NUMERIC) TO db_app;

-- Update fn_get_user_monthly_ai_usage to include new fields
-- Must DROP first because return type is changing (adding text_cost_cents, image_cost_cents, image_count)
DROP FUNCTION IF EXISTS fn_get_user_monthly_ai_usage(UUID);

CREATE OR REPLACE FUNCTION fn_get_user_monthly_ai_usage(p_user_id UUID)
RETURNS TABLE (
  total_tokens BIGINT,
  prompt_tokens BIGINT,
  completion_tokens BIGINT,
  total_requests INTEGER,
  total_cost_cents NUMERIC(10,5),
  prompt_cost_cents NUMERIC(10,5),
  completion_cost_cents NUMERIC(10,5),
  text_cost_cents NUMERIC(10,5),
  image_cost_cents NUMERIC(10,5),
  image_count BIGINT,
  last_request_at TIMESTAMPTZ
) AS $$
BEGIN
  RETURN QUERY
  SELECT
    COALESCE(SUM(au.total_tokens), 0)::BIGINT AS total_tokens,
    COALESCE(SUM(au.prompt_tokens), 0)::BIGINT AS prompt_tokens,
    COALESCE(SUM(au.completion_tokens), 0)::BIGINT AS completion_tokens,
    COALESCE(COUNT(*)::INTEGER, 0) AS total_requests,
    COALESCE(SUM(au.total_cost_cents), 0) AS total_cost_cents,
    COALESCE(SUM(au.prompt_cost_cents), 0) AS prompt_cost_cents,
    COALESCE(SUM(au.completion_cost_cents), 0) AS completion_cost_cents,
    COALESCE(SUM(au.total_cost_cents) FILTER (WHERE au.usage_type = 'text'), 0) AS text_cost_cents,
    COALESCE(SUM(au.total_cost_cents) FILTER (WHERE au.usage_type = 'image'), 0) AS image_cost_cents,
    COALESCE(SUM(au.image_count), 0)::BIGINT AS image_count,
    MAX(au.created_at) AS last_request_at
  FROM ai_usage au
  WHERE au.user_id = p_user_id
    AND au.created_at >= date_trunc('month', NOW());
END;
$$ LANGUAGE plpgsql STABLE;

ALTER FUNCTION fn_get_user_monthly_ai_usage(UUID) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_get_user_monthly_ai_usage(UUID) TO db_app;

-- =====================================================
-- Remove background_color columns from tables and views
-- =====================================================

-- Drop views that depend on these columns first
DROP VIEW IF EXISTS v_accounts;
DROP VIEW IF EXISTS v_categories;
DROP VIEW IF EXISTS v_history;

-- Remove background_color columns
ALTER TABLE accounts DROP COLUMN IF EXISTS background_color;
ALTER TABLE categories DROP COLUMN IF EXISTS background_color;
ALTER TABLE history DROP COLUMN IF EXISTS background_color;

-- Recreate views without background_color

CREATE OR REPLACE VIEW v_accounts AS
SELECT
  a.id AS id,
  a.budget_id AS bgt,
  a.name AS nm,
  a.description AS des,
  a.balance AS bal,
  a.foreground_color AS clr,
  a.icon_name AS icn,
  a.sort_order AS sort
FROM accounts a;

DO $$
BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'db_owner') THEN
    EXECUTE 'ALTER VIEW v_accounts OWNER TO db_owner';
  END IF;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'db_app') THEN
    EXECUTE 'GRANT SELECT ON v_accounts TO db_app';
  END IF;
END $$;

CREATE OR REPLACE VIEW v_categories AS
SELECT
  c.id AS id,
  c.budget_id AS bgt,
  c.type AS typ,
  c.name AS nm,
  c.description AS des,
  c.icon_name AS icn,
  c.foreground_color AS clr,
  c.sort_order AS sort,
  c.parent_id AS par
FROM categories c;

DO $$
BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'db_owner') THEN
    EXECUTE 'ALTER VIEW v_categories OWNER TO db_owner';
  END IF;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'db_app') THEN
    EXECUTE 'GRANT SELECT ON v_categories TO db_app';
  END IF;
END $$;

CREATE OR REPLACE VIEW v_history AS
SELECT
  h.id AS id,
  h.status AS sts,
  h.created_at AS dt,

  -- Item info
  h.budget_id AS "bgtId",
  h.item_id AS "itmId",
  h.position AS pos,
  h.due_date AS due,

  -- Item/change data
  h.name AS nm,
  h.description AS des,
  h.amount AS amt,
  h.paid_date AS pd,
  h.budgeted_amount AS "bgtAmt",

  -- Account info
  h.account_id AS "actId",
  h.account_name AS "actNm",

  -- Category info
  h.category_id AS "catId",
  h.category_type AS "catTyp",
  h.category_name AS "catNm",

  -- Category styling (bg removed)
  h.foreground_color AS clr,
  h.icon_name AS icn,

  -- Hashes for undo validation
  h.item_hash AS "itmHash",
  h.account_hash AS "actHash",
  h.category_hash AS "catHash",
  h.transaction_hash AS "txHsh"

FROM history h;

DO $$
BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'db_owner') THEN
    EXECUTE 'ALTER VIEW v_history OWNER TO db_owner';
  END IF;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'db_app') THEN
    EXECUTE 'GRANT SELECT ON v_history TO db_app';
  END IF;
END $$;
