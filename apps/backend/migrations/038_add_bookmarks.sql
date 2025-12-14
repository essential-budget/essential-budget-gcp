-- Migration: Add bookmark tables for themes and icon sets
-- Users can bookmark any theme or icon set (their own or community)

-- Theme bookmarks table (follows like pattern)
CREATE TABLE theme_bookmarks (
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  theme_id UUID NOT NULL REFERENCES user_themes(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  PRIMARY KEY (user_id, theme_id)
);

-- Icon set bookmarks table
CREATE TABLE icon_set_bookmarks (
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  icon_set_id UUID NOT NULL REFERENCES icon_sets(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  PRIMARY KEY (user_id, icon_set_id)
);

-- Indexes for efficient queries
CREATE INDEX idx_theme_bookmarks_user_id ON theme_bookmarks(user_id);
CREATE INDEX idx_icon_set_bookmarks_user_id ON icon_set_bookmarks(user_id);

-- Grant ownership to db_owner
ALTER TABLE theme_bookmarks OWNER TO db_owner;
ALTER TABLE icon_set_bookmarks OWNER TO db_owner;

-- Grant permissions to db_app
GRANT SELECT, INSERT, DELETE ON theme_bookmarks TO db_app;
GRANT SELECT, INSERT, DELETE ON icon_set_bookmarks TO db_app;
