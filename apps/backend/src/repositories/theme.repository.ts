import { BaseRepository, RepositoryOptions } from './base.repository';
import type {
  Theme,
  ThemeListItem,
  CreateTheme,
  UpdateTheme,
  ThemeVersion,
  ThemeListVersion,
  TimePeriod,
} from '@my-eb-app/shared/schemas/budget-tracker';
import { DEFAULT_TIME_PERIOD } from '@my-eb-app/shared/schemas/budget-tracker';

/**
 * Database row type for user_themes table
 */
interface ThemeRow {
  id: string;
  user_id: string;
  name: string;
  description: string | null;
  style_preset: string | null;
  theme_data: Record<string, unknown>;
  is_ai_generated: boolean;
  is_public: boolean;
  is_revoked: boolean;
  like_count: number;
  download_count: number;
  version: number;
  data_updated_at: Date;
  created_at: Date;
  updated_at: Date;
}

/**
 * ThemeRepository - Backend repository for theme operations
 * Returns data in exact frontend format
 *
 * SECURITY MODEL:
 * Themes follow an "owned or public" access model:
 * - Owner (user_id) can always read/write their own themes
 * - Public themes (is_public=true) are readable by anyone
 * - Revoked themes (is_revoked=true) are read-only
 * - fn_user_can_view_theme() handles implicit access via shared budgets
 *
 * row-security-ignore: Queries use owner filter, is_public check, or fn_user_can_view_theme
 */
export class ThemeRepository extends BaseRepository<Theme> {
  constructor(options?: RepositoryOptions) {
    super(options);
  }

  /**
   * Transform database row to frontend Theme format
   */
  private transformToFrontend(row: ThemeRow, creatorUsername?: string): Theme {
    // Handle theme_data - may be string (from unsafe()) or object (from tagged template)
    const themeData =
      typeof row.theme_data === 'string'
        ? JSON.parse(row.theme_data)
        : row.theme_data;

    return {
      id: row.id,
      userId: row.user_id,
      nm: row.name,
      ...(row.description && { desc: row.description }),
      stylePreset: row.style_preset as Theme['stylePreset'],
      data: themeData as Theme['data'],
      ai: row.is_ai_generated,
      pub: row.is_public,
      likeCnt: row.like_count,
      dlCnt: row.download_count,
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
      ai: row.is_ai_generated,
      pub: row.is_public,
      likeCnt: row.like_count,
      dlCnt: row.download_count,
      ver: row.version,
      crt: row.created_at.toISOString(),
      upd: row.updated_at.toISOString(),
      ...(row.is_revoked && { revoked: true }),
      ...this.extractListPreview(row.theme_data),
    };
  }

  /**
   * Extract the light-mode palette and font names for list previews.
   * Mirrors the SQL extraction in fn_search_public_themes and
   * fn_get_top_themes; a malformed or missing branch yields an empty
   * palette / null fonts and the mobile renderer falls back to defaults.
   */
  private extractListPreview(themeData: Record<string, unknown>): {
    palette: string[];
    headingFont: string | null;
    bodyFont: string | null;
  } {
    const light = themeData?.light as
      | {
          colors?: { palette?: unknown };
          typography?: { heading?: unknown; body?: unknown };
        }
      | undefined;
    const palette = Array.isArray(light?.colors?.palette)
      ? light.colors.palette.filter((c): c is string => typeof c === 'string')
      : [];
    const heading = light?.typography?.heading;
    const body = light?.typography?.body;
    return {
      palette,
      headingFont:
        typeof heading === 'string' && heading !== '' ? heading : null,
      bodyFont: typeof body === 'string' && body !== '' ? body : null,
    };
  }

  /**
   * Verify user owns the theme and optionally check if it's not revoked.
   * @param skipRevocationCheck - Set to true to allow operations on revoked themes (e.g., publishing)
   * @throws Error if not authorized or if the theme is revoked (when check is enabled)
   * @returns The theme metadata if authorized
   */
  private async verifyOwnershipAndNotRevoked(
    userId: string,
    themeId: string,
    operation: 'update' | 'delete',
    skipRevocationCheck = false,
  ): Promise<{ user_id: string; is_revoked: boolean }> {
    // row-security-ignore: This IS the authorization check - fetches theme to verify ownership
    const [theme] = await this.sqlClient<
      [{ user_id: string; is_revoked: boolean } | undefined]
    >`
      SELECT user_id, is_revoked FROM user_themes WHERE id = ${themeId}
    `;

    if (!theme || theme.user_id !== userId) {
      throw new Error(`Not authorized to ${operation} this theme`);
    }

    if (theme.is_revoked && !skipRevocationCheck) {
      throw new Error(`Cannot ${operation} a revoked theme`);
    }

    return theme;
  }

  /**
   * Get all themes for a user
   */
  async findByUserId(userId: string): Promise<ThemeListItem[]> {
    // toctou-ignore: Read-only query with user_id filter; no check-then-act pattern
    const result = await this.sqlClient<ThemeRow[]>`
      SELECT
        id, user_id, name, description, style_preset,
        theme_data, is_ai_generated, is_public, is_revoked,
        like_count, download_count, version, data_updated_at, created_at, updated_at
      FROM user_themes
      WHERE user_id = ${userId}
      ORDER BY updated_at DESC
    `;

    // Get user's bookmarks for their themes
    let userBookmarks = new Set<string>();
    if (result.length > 0) {
      const themeIds = result.map((r) => r.id);
      // row-security-ignore: theme_bookmarks filtered by user_id - user can only see own bookmarks
      const bookmarks = await this.sqlClient<Array<{ theme_id: string }>>`
        SELECT theme_id FROM theme_bookmarks
        WHERE user_id = ${userId} AND theme_id = ANY(${themeIds})
      `;
      userBookmarks = new Set(bookmarks.map((b) => b.theme_id));
    }

    return result.map((row) => ({
      ...this.transformToListItem(row),
      isBookmarked: userBookmarks.has(row.id),
    }));
  }

  /**
   * Find a single theme by ID
   */
  async findById(themeId: string): Promise<Theme | null> {
    // row-security-ignore: Internal lookup - caller must verify access authorization
    const [theme] = await this.sqlClient<ThemeRow[]>`
      SELECT
        t.id, t.user_id, t.name, t.description, t.style_preset,
        t.theme_data, t.is_ai_generated, t.is_public, t.is_revoked,
        t.like_count, t.download_count, t.version, t.data_updated_at, t.created_at, t.updated_at
      FROM user_themes t
      WHERE t.id = ${themeId}
    `;

    if (!theme) return null;

    // row-security-ignore: users table lookup for public display name within authorized context
    const [user] = await this.sqlClient<[{ username: string | null }]>`
      SELECT username FROM users WHERE id = ${theme.user_id}
    `;

    return this.transformToFrontend(theme, user?.username || undefined);
  }

  /**
   * Find a theme by ID with user access check
   * Uses fn_user_can_view_theme to check implicit access via shared budgets
   */
  async findByIdForUser(
    userId: string,
    themeId: string,
  ): Promise<Theme | null> {
    // row-security-ignore: fn_user_can_view_theme provides authorization check (owner, public, or shared budget access)
    const [theme] = await this.sqlClient<ThemeRow[]>`
      SELECT
        t.id, t.user_id, t.name, t.description, t.style_preset,
        t.theme_data, t.is_ai_generated, t.is_public, t.is_revoked,
        t.like_count, t.download_count, t.version, t.data_updated_at, t.created_at, t.updated_at
      FROM user_themes t
      WHERE t.id = ${themeId}
        AND fn_user_can_view_theme(${userId}::uuid, ${themeId}::uuid)
    `;

    if (!theme) return null;

    // row-security-ignore: users table lookup for public display name within authorized context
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
        user_id, name, description, style_preset,
        theme_data, is_ai_generated
      ) VALUES (
        ${userId},
        ${data.nm},
        ${data.desc || null},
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
   * @throws Error if the theme is revoked (cannot be modified after revocation, except for publishing)
   */
  async update(
    userId: string,
    themeId: string,
    updates: UpdateTheme,
  ): Promise<Theme | null> {
    // Allow publishing a revoked theme (only pub field, nothing else)
    const isPublishOnly =
      updates.pub === true &&
      updates.nm === undefined &&
      updates.desc === undefined &&
      updates.data === undefined;

    // Verify ownership; skip revocation check if only publishing
    await this.verifyOwnershipAndNotRevoked(
      userId,
      themeId,
      'update',
      isPublishOnly,
    );

    // Build update object - track which fields are JSONB for proper casting
    const updateFields: Record<string, unknown> = {};
    const jsonbFields = new Set<string>();

    if (updates.nm !== undefined) updateFields.name = updates.nm;
    if (updates.desc !== undefined) updateFields.description = updates.desc;
    if (updates.stylePreset !== undefined)
      updateFields.style_preset = updates.stylePreset;
    // JSONB fields need to be stringified and cast to ::jsonb in SQL
    if (updates.data !== undefined) {
      updateFields.theme_data = JSON.stringify(updates.data);
      jsonbFields.add('theme_data');
    }
    if (updates.pub !== undefined) {
      updateFields.is_public = updates.pub;
      // Publishing also revokes edit/delete permissions
      if (updates.pub === true) {
        updateFields.is_revoked = true;
        updateFields.revoked_at = new Date().toISOString();
      }
    }

    if (Object.keys(updateFields).length === 0) {
      return this.findByIdForUser(userId, themeId);
    }

    // Build SET clause dynamically - cast JSONB fields to prevent double-encoding
    const setClauses = Object.entries(updateFields)
      .map(([key], idx) => {
        const paramRef = `$${idx + 3}`;
        // Cast JSONB fields to prevent storing as string
        return jsonbFields.has(key)
          ? `${key} = ${paramRef}::jsonb`
          : `${key} = ${paramRef}`;
      })
      .join(', ');
    const values = Object.values(updateFields) as (
      | string
      | number
      | boolean
      | null
    )[];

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
   * Also clears theme_id from ALL budgets that reference this theme (in same transaction)
   * @throws Error if the theme is revoked (cannot be deleted after revocation)
   */
  async delete(userId: string, themeId: string): Promise<boolean> {
    return this.executeInTransaction(async () => {
      // toctou-ignore: FOR UPDATE lock prevents race condition between SELECT and subsequent DELETE
      // row-security-ignore: This IS the authorization check - fetches and locks theme to verify ownership
      const [theme] = await this.sqlClient<
        [{ user_id: string; is_revoked: boolean } | undefined]
      >`
        SELECT user_id, is_revoked FROM user_themes
        WHERE id = ${themeId}
        FOR UPDATE
      `;

      if (!theme || theme.user_id !== userId) {
        throw new Error(
          'Theme not found or you do not have permission to delete it',
        );
      }
      if (theme.is_revoked) {
        throw new Error('Cannot delete a revoked theme');
      }

      // Clear theme_id from ALL budgets using this theme (not just user's own budgets)
      // This handles cases where the theme was copied or shared budgets reference it
      // row-security-ignore: Owner verified above; only nullifying FK reference to prevent orphans
      await this.sqlClient`
        UPDATE budgets
        SET theme_id = NULL, updated_at = NOW()
        WHERE theme_id = ${themeId}
      `;

      // Delete the theme
      const result = await this.sqlClient`
        DELETE FROM user_themes
        WHERE id = ${themeId} AND user_id = ${userId}
      `;

      return result.count > 0;
    });
  }

  /**
   * Get theme version info for caching
   */
  async getVersion(
    userId: string,
    themeId: string,
  ): Promise<ThemeVersion | null> {
    // RETURNS TABLE: select FROM it, never through callFunction. See getUsage.
    // row-security-ignore: fn_get_theme_version handles access control internally
    const result = await this.sqlClient<
      Array<{
        theme_version: number;
        cache_key: string;
      }>
    >`
      SELECT * FROM fn_get_theme_version(${userId}, ${themeId})
    `;

    if (!result || result.length === 0) return null;

    const row = result[0];
    return {
      themeVer: row.theme_version,
      cacheKey: row.cache_key,
    };
  }

  /**
   * Get theme list version for caching
   */
  async getListVersion(userId: string): Promise<ThemeListVersion> {
    // RETURNS TABLE: select FROM it, never through callFunction. See getUsage.
    // row-security-ignore: scoped to the caller's own user id
    const result = await this.sqlClient<
      Array<{
        list_version: number;
        cache_key: string;
      }>
    >`
      SELECT * FROM fn_get_theme_list_version(${userId})
    `;

    if (!result || result.length === 0) {
      return { listVer: 0, cacheKey: `${userId}:themes:0` };
    }

    return {
      listVer: result[0].list_version,
      cacheKey: result[0].cache_key,
    };
  }

  /**
   * Search public themes
   * Returns themes and total count in a single optimized query
   */
  async searchPublic(
    userId: string,
    query?: string,
    sortBy: 'popular' | 'likes' | 'recent' = 'popular',
    limit = 20,
    offset = 0,
    bookmarkedOnly?: boolean,
    likedOnly?: boolean,
  ): Promise<{ themes: ThemeListItem[]; totalCount: number }> {
    const result = await this.sqlClient<
      Array<{
        id: string;
        name: string;
        description: string | null;
        creator_id: string;
        creator_username: string | null;
        like_count: number;
        download_count: number;
        created_at: Date;
        is_liked: boolean;
        is_bookmarked: boolean;
        palette: string[] | null;
        heading_font: string | null;
        body_font: string | null;
        total_count: string;
      }>
    >`
      SELECT * FROM fn_search_public_themes(
        ${userId},
        ${query || null},
        ${sortBy},
        ${limit},
        ${offset},
        ${bookmarkedOnly ?? false},
        ${likedOnly ?? false}
      )
    `;

    // Both filters are applied inside the function, ahead of its LIMIT and its
    // window count, so this page is a real page and total_count is the total
    // of matching rows. Filtering here instead used to return short pages
    // against an unfiltered total.
    const totalCount =
      result.length > 0 ? parseInt(result[0].total_count, 10) : 0;

    const themes = result.map((row) => ({
      id: row.id,
      nm: row.name,
      desc: row.description || undefined,
      ai: true, // Public themes are AI-generated
      pub: true,
      likeCnt: row.like_count,
      dlCnt: row.download_count,
      creatorUn: row.creator_username,
      ver: 1,
      crt: row.created_at.toISOString(),
      upd: row.created_at.toISOString(),
      isLiked: row.is_liked,
      isBookmarked: row.is_bookmarked,
      palette: row.palette ?? [],
      headingFont: row.heading_font,
      bodyFont: row.body_font,
    }));

    return { themes, totalCount };
  }

  /**
   * Like a theme
   */
  async likeTheme(userId: string, themeId: string): Promise<void> {
    // row-security-ignore: theme_likes INSERT uses authenticated user_id - user can only create own likes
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
    // row-security-ignore: theme_likes DELETE filtered by user_id - user can only delete own likes
    await this.sqlClient`
      DELETE FROM theme_likes
      WHERE user_id = ${userId} AND theme_id = ${themeId}
    `;
  }

  /**
   * Check if user has liked a theme
   */
  async hasLiked(userId: string, themeId: string): Promise<boolean> {
    // row-security-ignore: theme_likes filtered by user_id - user can only check own likes
    const [result] = await this.sqlClient<[{ exists: boolean }]>`
      SELECT EXISTS(
        SELECT 1 FROM theme_likes
        WHERE user_id = ${userId} AND theme_id = ${themeId}
      ) as exists
    `;
    return result?.exists ?? false;
  }

  // ============================================================================
  // FEATURED CONTENT (Discover Page)
  // ============================================================================

  /**
   * Get top-liked themes for the Discover page
   * @param period - 'day', 'week', 'month', or 'year'
   */
  async getTopThemes(
    userId: string,
    period: TimePeriod = DEFAULT_TIME_PERIOD,
    limit: number = 10,
  ): Promise<
    Array<{
      id: string;
      name: string;
      description: string | null;
      likeCnt: number;
      dlCnt: number;
      periodLikes: number;
      isLiked: boolean;
      creatorUn: string | null;
      palette: string[];
      headingFont: string | null;
      bodyFont: string | null;
    }>
  > {
    // row-security-ignore: fn_get_top_themes only returns public themes
    const rows = await this.sqlClient<
      Array<{
        id: string;
        name: string;
        description: string | null;
        like_count: number;
        download_count: number;
        period_likes: string;
        is_liked: boolean;
        creator_username: string | null;
        palette: string[] | null;
        heading_font: string | null;
        body_font: string | null;
      }>
    >`
      SELECT * FROM fn_get_top_themes(${userId}, ${period}, ${limit})
    `;

    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      description: row.description,
      likeCnt: row.like_count,
      dlCnt: row.download_count,
      periodLikes: parseInt(row.period_likes, 10),
      isLiked: row.is_liked,
      creatorUn: row.creator_username,
      palette: row.palette ?? [],
      headingFont: row.heading_font,
      bodyFont: row.body_font,
    }));
  }

  /**
   * Count themes for a user
   */
  async countByUserId(userId: string): Promise<number> {
    // toctou-ignore: Read-only count query; result used for informational purposes only
    const [result] = await this.sqlClient<[{ count: string }]>`
      SELECT COUNT(*) as count FROM user_themes WHERE user_id = ${userId}
    `;
    return parseInt(result?.count ?? '0', 10);
  }

  /**
   * Count published themes for a user
   */
  async countPublishedByUserId(userId: string): Promise<number> {
    // toctou-ignore: Read-only count query; result used for informational purposes only
    const [result] = await this.sqlClient<[{ count: string }]>`
      SELECT COUNT(*) as count FROM user_themes
      WHERE user_id = ${userId} AND is_public = TRUE
    `;
    return parseInt(result?.count ?? '0', 10);
  }

  /**
   * Get theme usage by budgets
   * Returns details about which budgets use this theme
   */
  async getUsage(
    userId: string,
    themeId: string,
  ): Promise<{
    totalBudgets: number;
    accessibleBudgets: Array<{ id: string; name: string }>;
    inaccessibleCount: number;
  }> {
    // fn_theme_usage RETURNS TABLE, so it has to be selected FROM, not called
    // in the select list. callFunction builds `SELECT fn(...)`, which yields a
    // single composite column; `result[0].total_budgets` was then undefined,
    // parseInt gave NaN, and NaN serialises to null. That is why the route
    // answered `{"totalBudgets": null}` and the "in use" dialogs never opened.
    // row-security-ignore: fn_theme_usage handles access control internally
    const result = await this.sqlClient<
      Array<{
        total_budgets: string;
        accessible_budgets: Array<{ id: string; name: string }> | null;
        inaccessible_count: string;
      }>
    >`
      SELECT * FROM fn_theme_usage(${userId}, ${themeId})
    `;

    if (!result || result.length === 0) {
      return { totalBudgets: 0, accessibleBudgets: [], inaccessibleCount: 0 };
    }

    const row = result[0];
    return {
      totalBudgets: parseInt(row.total_budgets, 10),
      accessibleBudgets: row.accessible_budgets || [],
      inaccessibleCount: parseInt(row.inaccessible_count, 10),
    };
  }

  /**
   * Check if theme is revoked
   */
  async isRevoked(themeId: string): Promise<boolean> {
    // row-security-ignore: Revocation status is non-sensitive metadata - used for validation
    const [result] = await this.sqlClient<
      [{ is_revoked: boolean } | undefined]
    >`
      SELECT is_revoked FROM user_themes WHERE id = ${themeId}
    `;
    return result?.is_revoked ?? false;
  }

  /**
   * Revoke theme permissions
   */
  async revoke(userId: string, themeId: string): Promise<boolean> {
    const result = await this.callFunction<boolean>('fn_revoke_theme', [
      userId,
      themeId,
    ]);
    return result;
  }

  // ============================================================================
  // PUBLIC PROFILE QUERIES
  // ============================================================================

  /**
   * Find published themes by creator username
   * Used for public profile pages
   */
  async findPublishedByUsername(
    username: string,
    requestingUserId: string,
  ): Promise<
    Array<
      ThemeListItem & { creatorUn?: string; isLiked?: boolean; dlCnt?: number }
    >
  > {
    // row-security-ignore: Public themes (is_public=TRUE) are intentionally world-readable; users table joined for public username
    const result = await this.sqlClient<
      Array<{
        id: string;
        name: string;
        description: string | null;
        is_ai_generated: boolean;
        is_public: boolean;
        is_revoked: boolean;
        like_count: number;
        download_count: number;
        version: number;
        created_at: Date;
        updated_at: Date;
        creator_username: string | null;
        is_liked: boolean;
      }>
    >`
      SELECT
        t.id,
        t.name,
        t.description,
        t.is_ai_generated,
        t.is_public,
        t.is_revoked,
        t.like_count,
        t.download_count,
        t.version,
        t.created_at,
        t.updated_at,
        u.username as creator_username,
        EXISTS(
          SELECT 1 FROM theme_likes l
          WHERE l.theme_id = t.id AND l.user_id = ${requestingUserId}
        ) as is_liked
      FROM user_themes t
      JOIN users u ON u.id = t.user_id
      WHERE t.is_public = TRUE
        AND LOWER(u.username) = LOWER(${username})
      ORDER BY t.like_count DESC, t.updated_at DESC
    `;

    return result.map((row) => ({
      id: row.id,
      nm: row.name,
      ...(row.description && { desc: row.description }),
      ai: row.is_ai_generated,
      pub: row.is_public,
      likeCnt: row.like_count,
      dlCnt: row.download_count,
      ver: row.version,
      crt: row.created_at.toISOString(),
      upd: row.updated_at.toISOString(),
      ...(row.is_revoked && { revoked: true }),
      creatorUn: row.creator_username || undefined,
      isLiked: row.is_liked,
    }));
  }

  /**
   * Alias for likeTheme (for consistency with profile routes)
   */
  async like(themeId: string, userId: string): Promise<void> {
    return this.likeTheme(userId, themeId);
  }

  /**
   * Alias for unlikeTheme (for consistency with profile routes)
   */
  async unlike(themeId: string, userId: string): Promise<void> {
    return this.unlikeTheme(userId, themeId);
  }

  // ============================================================================
  // BOOKMARK METHODS
  // ============================================================================

  /**
   * Bookmark a theme
   */
  async bookmarkTheme(userId: string, themeId: string): Promise<void> {
    // row-security-ignore: theme_bookmarks INSERT uses authenticated user_id - user can only create own bookmarks
    await this.sqlClient`
      INSERT INTO theme_bookmarks (user_id, theme_id)
      VALUES (${userId}, ${themeId})
      ON CONFLICT (user_id, theme_id) DO NOTHING
    `;
  }

  /**
   * Remove bookmark from a theme
   */
  async unbookmarkTheme(userId: string, themeId: string): Promise<void> {
    // row-security-ignore: theme_bookmarks DELETE filtered by user_id - user can only delete own bookmarks
    await this.sqlClient`
      DELETE FROM theme_bookmarks
      WHERE user_id = ${userId} AND theme_id = ${themeId}
    `;
  }

  /**
   * Check if user has bookmarked a theme
   */
  async hasBookmarked(userId: string, themeId: string): Promise<boolean> {
    // row-security-ignore: theme_bookmarks filtered by user_id - user can only check own bookmarks
    const [result] = await this.sqlClient<[{ exists: boolean }]>`
      SELECT EXISTS(
        SELECT 1 FROM theme_bookmarks
        WHERE user_id = ${userId} AND theme_id = ${themeId}
      ) as exists
    `;
    return result?.exists ?? false;
  }

  /**
   * Get all theme IDs that a user has bookmarked
   */
  async getUserBookmarkedThemeIds(userId: string): Promise<string[]> {
    // row-security-ignore: theme_bookmarks filtered by user_id - user can only see own bookmarks
    const result = await this.sqlClient<Array<{ theme_id: string }>>`
      SELECT theme_id FROM theme_bookmarks WHERE user_id = ${userId}
    `;
    return result.map((row) => row.theme_id);
  }

  /**
   * Alias for bookmarkTheme (for consistency with profile routes)
   */
  async bookmark(themeId: string, userId: string): Promise<void> {
    return this.bookmarkTheme(userId, themeId);
  }

  /**
   * Alias for unbookmarkTheme (for consistency with profile routes)
   */
  async unbookmark(themeId: string, userId: string): Promise<void> {
    return this.unbookmarkTheme(userId, themeId);
  }

  // ============================================================================
  // DOWNLOAD COUNT METHODS
  // ============================================================================

  /**
   * Increment download count for a theme
   * Called when a user copies/applies a public theme
   */
  async incrementDownloadCount(themeId: string): Promise<number> {
    // row-security-ignore: Download count increment is allowed for any theme (public metrics tracking)
    const [result] = await this.sqlClient<[{ download_count: number }]>`
      UPDATE user_themes
      SET download_count = download_count + 1
      WHERE id = ${themeId}
      RETURNING download_count
    `;
    return result?.download_count ?? 0;
  }

  // ============================================================================
  // ONBOARDING METHODS
  // ============================================================================

  /**
   * Find a public theme by name and creator username
   * Used for finding default themes during onboarding
   * Note: creator can be NULL if user deleted their account (published themes are retained)
   */
  async findPublicByNameAndCreator(
    name: string,
    creatorUsername: string,
  ): Promise<{ id: string } | null> {
    // row-security-ignore: Public themes are intentionally world-readable
    const [result] = await this.sqlClient<[{ id: string } | undefined]>`
      SELECT t.id FROM user_themes t
      LEFT JOIN users u ON u.id = t.user_id
      WHERE t.name = ${name}
        AND (LOWER(u.username) = LOWER(${creatorUsername}) OR t.user_id IS NULL)
        AND t.is_public = TRUE
      LIMIT 1
    `;
    return result ?? null;
  }

  /**
   * Get popular public themes for onboarding
   * Returns top themes sorted by popularity with optional default theme prioritized first
   */
  async getPopularPublic(
    limit: number,
    defaultThemeId?: string | null,
  ): Promise<
    Array<{
      id: string;
      nm: string;
      desc?: string;
      likeCnt: number;
      dlCnt: number;
      creatorUn?: string;
    }>
  > {
    // Normalize undefined to null for SQL template
    const themeIdToUse = defaultThemeId ?? null;

    // row-security-ignore: Public themes are intentionally world-readable
    const rows = await this.sqlClient<
      Array<{
        id: string;
        name: string;
        description: string | null;
        like_count: number;
        download_count: number;
        creator_username: string | null;
      }>
    >`
      SELECT
        t.id,
        t.name,
        t.description,
        t.like_count,
        t.download_count,
        u.username as creator_username
      FROM user_themes t
      LEFT JOIN users u ON u.id = t.user_id
      WHERE t.is_public = TRUE
      ORDER BY
        CASE WHEN ${themeIdToUse}::uuid IS NOT NULL AND t.id = ${themeIdToUse}::uuid THEN 0 ELSE 1 END,
        (t.download_count + t.like_count) DESC,
        t.created_at DESC
      LIMIT ${limit}
    `;

    return rows.map(
      (row: {
        id: string;
        name: string;
        description: string | null;
        like_count: number;
        download_count: number;
        creator_username: string | null;
      }) => ({
        id: row.id,
        nm: row.name,
        ...(row.description && { desc: row.description }),
        likeCnt: row.like_count,
        dlCnt: row.download_count,
        ...(row.creator_username && { creatorUn: row.creator_username }),
      }),
    );
  }
}

// Factory function to create repository with options
export function createThemeRepository(
  options?: RepositoryOptions,
): ThemeRepository {
  return new ThemeRepository(options);
}
