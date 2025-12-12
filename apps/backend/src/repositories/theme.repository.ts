import { BaseRepository, RepositoryOptions } from './base.repository';
import type {
  Theme,
  ThemeListItem,
  CreateTheme,
  UpdateTheme,
  ThemeVersion,
  ThemeListVersion,
} from '@my-eb-app/shared/schemas/budget-tracker';

/**
 * Database row type for user_themes table
 */
interface ThemeRow {
  id: string;
  user_id: string;
  name: string;
  description: string | null;
  icon_set_id: string | null;
  style_preset: string | null;
  theme_data: Record<string, unknown>;
  prompts: Record<string, unknown> | null;
  is_ai_generated: boolean;
  is_public: boolean;
  is_template: boolean;
  copied_from_id: string | null;
  copy_count: number;
  like_count: number;
  version: number;
  data_updated_at: Date;
  created_at: Date;
  updated_at: Date;
}

/**
 * ThemeRepository - Backend repository for theme operations
 * Returns data in exact frontend format
 */
export class ThemeRepository extends BaseRepository<Theme> {
  constructor(options?: RepositoryOptions) {
    super(options);
  }

  /**
   * Transform database row to frontend Theme format
   */
  private transformToFrontend(
    row: ThemeRow,
    creatorUsername?: string,
  ): Theme {
    // Handle theme_data - may be string (from unsafe()) or object (from tagged template)
    const themeData = typeof row.theme_data === 'string'
      ? JSON.parse(row.theme_data)
      : row.theme_data;

    // Handle prompts - may be string (from unsafe()) or object (from tagged template)
    const prompts = row.prompts
      ? (typeof row.prompts === 'string' ? JSON.parse(row.prompts) : row.prompts)
      : null;

    return {
      id: row.id,
      userId: row.user_id,
      nm: row.name,
      ...(row.description && { desc: row.description }),
      icnSetId: row.icon_set_id,
      stylePreset: row.style_preset as Theme['stylePreset'],
      data: themeData as Theme['data'],
      ...(prompts && { prm: prompts as Theme['prm'] }),
      ai: row.is_ai_generated,
      pub: row.is_public,
      cpFrom: row.copied_from_id,
      cpCnt: row.copy_count,
      likeCnt: row.like_count,
      ver: row.version,
      ...(creatorUsername && { creatorUn: creatorUsername }),
      crt: row.created_at.toISOString(),
      upd: row.updated_at.toISOString(),
    };
  }

  /**
   * Transform database row to lightweight list item format
   */
  private transformToListItem(row: ThemeRow): ThemeListItem {
    return {
      id: row.id,
      nm: row.name,
      ...(row.description && { desc: row.description }),
      icnSetId: row.icon_set_id,
      ai: row.is_ai_generated,
      pub: row.is_public,
      cpCnt: row.copy_count,
      likeCnt: row.like_count,
      ver: row.version,
      upd: row.updated_at.toISOString(),
    };
  }

  /**
   * Get all themes for a user
   */
  async findByUserId(userId: string): Promise<ThemeListItem[]> {
    const result = await this.sqlClient<ThemeRow[]>`
      SELECT
        id, user_id, name, description, icon_set_id, style_preset,
        theme_data, prompts, is_ai_generated, is_public,
        copied_from_id, copy_count, like_count, version,
        data_updated_at, created_at, updated_at
      FROM user_themes
      WHERE user_id = ${userId}
      ORDER BY updated_at DESC
    `;

    return result.map(row => this.transformToListItem(row));
  }

  /**
   * Find a single theme by ID
   */
  async findById(themeId: string): Promise<Theme | null> {
    const [theme] = await this.sqlClient<ThemeRow[]>`
      SELECT
        t.id, t.user_id, t.name, t.description, t.icon_set_id, t.style_preset,
        t.theme_data, t.prompts, t.is_ai_generated, t.is_public,
        t.copied_from_id, t.copy_count, t.like_count, t.version,
        t.data_updated_at, t.created_at, t.updated_at
      FROM user_themes t
      WHERE t.id = ${themeId}
    `;

    if (!theme) return null;

    // Get creator username
    const [user] = await this.sqlClient<[{ username: string | null }]>`
      SELECT username FROM users WHERE id = ${theme.user_id}
    `;

    return this.transformToFrontend(theme, user?.username || undefined);
  }

  /**
   * Find a theme by ID with user access check
   */
  async findByIdForUser(userId: string, themeId: string): Promise<Theme | null> {
    const [theme] = await this.sqlClient<ThemeRow[]>`
      SELECT
        t.id, t.user_id, t.name, t.description, t.icon_set_id, t.style_preset,
        t.theme_data, t.prompts, t.is_ai_generated, t.is_public,
        t.copied_from_id, t.copy_count, t.like_count, t.version,
        t.data_updated_at, t.created_at, t.updated_at
      FROM user_themes t
      WHERE t.id = ${themeId}
        AND (t.user_id = ${userId} OR t.is_public = TRUE)
    `;

    if (!theme) return null;

    // Get creator username
    const [user] = await this.sqlClient<[{ username: string | null }]>`
      SELECT username FROM users WHERE id = ${theme.user_id}
    `;

    return this.transformToFrontend(theme, user?.username || undefined);
  }

  /**
   * Create a new theme
   */
  async create(userId: string, data: CreateTheme): Promise<Theme> {
    const [created] = await this.sqlClient<ThemeRow[]>`
      INSERT INTO user_themes (
        user_id, name, description, icon_set_id, style_preset,
        theme_data, is_ai_generated
      ) VALUES (
        ${userId},
        ${data.nm},
        ${data.desc || null},
        ${data.icnSetId || null},
        ${data.stylePreset || null},
        ${this.sqlClient.json(data.data as never)},
        ${data.ai ?? false}
      )
      RETURNING *
    `;

    return this.transformToFrontend(created);
  }

  /**
   * Update a theme
   */
  async update(userId: string, themeId: string, updates: UpdateTheme): Promise<Theme | null> {
    // Build update object - track which fields are JSONB for proper casting
    const updateFields: Record<string, unknown> = {};
    const jsonbFields = new Set<string>();

    if (updates.nm !== undefined) updateFields.name = updates.nm;
    if (updates.desc !== undefined) updateFields.description = updates.desc;
    if (updates.icnSetId !== undefined) updateFields.icon_set_id = updates.icnSetId;
    if (updates.stylePreset !== undefined) updateFields.style_preset = updates.stylePreset;
    // JSONB fields need to be stringified and cast to ::jsonb in SQL
    if (updates.data !== undefined) {
      updateFields.theme_data = JSON.stringify(updates.data);
      jsonbFields.add('theme_data');
    }
    if (updates.pub !== undefined) updateFields.is_public = updates.pub;

    if (Object.keys(updateFields).length === 0) {
      return this.findByIdForUser(userId, themeId);
    }

    // Build SET clause dynamically - cast JSONB fields to prevent double-encoding
    const setClauses = Object.entries(updateFields)
      .map(([key], idx) => {
        const paramRef = `$${idx + 3}`;
        // Cast JSONB fields to prevent storing as string
        return jsonbFields.has(key) ? `${key} = ${paramRef}::jsonb` : `${key} = ${paramRef}`;
      })
      .join(', ');
    const values = Object.values(updateFields) as (string | number | boolean | null)[];

    // sql-injection-ignore: setClauses built from validated field names; values are parameterized
    const result = await this.sqlClient.unsafe<ThemeRow[]>(
      `UPDATE user_themes
       SET ${setClauses}, updated_at = NOW()
       WHERE id = $1 AND user_id = $2
       RETURNING *`,
      [themeId, userId, ...values],
    );

    if (result.length === 0) return null;

    return this.transformToFrontend(result[0]);
  }

  /**
   * Delete a theme
   * Also clears theme_id from any budgets that reference this theme
   */
  async delete(userId: string, themeId: string): Promise<boolean> {
    // First, clear theme_id from any budgets using this theme
    // Note: budgets ownership is via budget_access.shared_with_user_id + permission='owner'
    await this.sqlClient`
      UPDATE budgets b
      SET theme_id = NULL, updated_at = NOW()
      FROM budget_access ba
      WHERE b.id = ba.budget_id
        AND ba.shared_with_user_id = ${userId}
        AND ba.permission = 'owner'
        AND b.theme_id = ${themeId}
    `;

    // Then delete the theme
    const result = await this.sqlClient`
      DELETE FROM user_themes
      WHERE id = ${themeId} AND user_id = ${userId}
    `;

    return result.count > 0;
  }

  /**
   * Get theme version info for caching
   */
  async getVersion(userId: string, themeId: string): Promise<ThemeVersion | null> {
    const result = await this.callFunction<{
      theme_version: number;
      icon_set_id: string | null;
      icon_set_version: number;
      user_overrides_version: number;
      cache_key: string;
    }[]>('fn_get_theme_version', [userId, themeId]);

    if (!result || result.length === 0) return null;

    const row = result[0];
    return {
      themeVer: row.theme_version,
      icnSetId: row.icon_set_id,
      icnSetVer: row.icon_set_version,
      usrOverVer: row.user_overrides_version,
      cacheKey: row.cache_key,
    };
  }

  /**
   * Get theme list version for caching
   */
  async getListVersion(userId: string): Promise<ThemeListVersion> {
    const result = await this.callFunction<{
      list_version: number;
      cache_key: string;
    }[]>('fn_get_theme_list_version', [userId]);

    if (!result || result.length === 0) {
      return { listVer: 0, cacheKey: `${userId}:themes:0` };
    }

    return {
      listVer: result[0].list_version,
      cacheKey: result[0].cache_key,
    };
  }

  /**
   * Copy a public theme
   */
  async copyTheme(userId: string, sourceThemeId: string): Promise<string> {
    const result = await this.callFunction<string>('fn_copy_theme', [userId, sourceThemeId]);
    return result;
  }

  /**
   * Search public themes
   */
  async searchPublic(
    query?: string,
    sortBy: 'popular' | 'copies' | 'likes' | 'recent' = 'popular',
    limit = 20,
    offset = 0,
  ): Promise<ThemeListItem[]> {
    const result = await this.sqlClient<Array<{
      id: string;
      name: string;
      description: string | null;
      icon_set_id: string | null;
      icon_set_name: string | null;
      creator_id: string;
      creator_username: string | null;
      copy_count: number;
      like_count: number;
      created_at: Date;
    }>>`
      SELECT * FROM fn_search_public_themes(
        ${query || null},
        ${sortBy},
        ${limit},
        ${offset}
      )
    `;

    return result.map(row => ({
      id: row.id,
      nm: row.name,
      desc: row.description || undefined,
      icnSetId: row.icon_set_id,
      ai: true, // Public themes are AI-generated
      pub: true,
      cpCnt: row.copy_count,
      likeCnt: row.like_count,
      ver: 1,
      upd: row.created_at.toISOString(),
    }));
  }

  /**
   * Get pre-built template themes
   */
  async getTemplates(): Promise<ThemeListItem[]> {
    const result = await this.sqlClient<ThemeRow[]>`
      SELECT
        id, user_id, name, description, icon_set_id, style_preset,
        theme_data, prompts, is_ai_generated, is_public,
        copied_from_id, copy_count, like_count, version,
        data_updated_at, created_at, updated_at
      FROM user_themes
      WHERE is_template = TRUE
      ORDER BY name ASC
    `;

    return result.map(row => this.transformToListItem(row));
  }

  /**
   * Like a theme
   */
  async likeTheme(userId: string, themeId: string): Promise<void> {
    await this.sqlClient`
      INSERT INTO theme_likes (user_id, theme_id)
      VALUES (${userId}, ${themeId})
      ON CONFLICT (user_id, theme_id) DO NOTHING
    `;
  }

  /**
   * Unlike a theme
   */
  async unlikeTheme(userId: string, themeId: string): Promise<void> {
    await this.sqlClient`
      DELETE FROM theme_likes
      WHERE user_id = ${userId} AND theme_id = ${themeId}
    `;
  }

  /**
   * Check if user has liked a theme
   */
  async hasLiked(userId: string, themeId: string): Promise<boolean> {
    const [result] = await this.sqlClient<[{ exists: boolean }]>`
      SELECT EXISTS(
        SELECT 1 FROM theme_likes
        WHERE user_id = ${userId} AND theme_id = ${themeId}
      ) as exists
    `;
    return result?.exists ?? false;
  }

  /**
   * Count themes for a user
   */
  async countByUserId(userId: string): Promise<number> {
    const [result] = await this.sqlClient<[{ count: string }]>`
      SELECT COUNT(*) as count FROM user_themes WHERE user_id = ${userId}
    `;
    return parseInt(result?.count ?? '0', 10);
  }

  /**
   * Count published themes for a user
   */
  async countPublishedByUserId(userId: string): Promise<number> {
    const [result] = await this.sqlClient<[{ count: string }]>`
      SELECT COUNT(*) as count FROM user_themes
      WHERE user_id = ${userId} AND is_public = TRUE
    `;
    return parseInt(result?.count ?? '0', 10);
  }
}

// Factory function to create repository with options
export function createThemeRepository(options?: RepositoryOptions): ThemeRepository {
  return new ThemeRepository(options);
}
