import { BaseRepository, RepositoryOptions } from './base.repository';
import type {
  IconSet,
  IconSetListItem,
  IconItem,
  EffectiveIcon,
  IconOverride,
  CreateIconSet,
  UpdateIconSet,
  CreateIcon,
  UpdateIcon,
  IconSetVersion,
  LineThickness,
} from '@my-eb-app/shared/schemas/budget-tracker';
import { createIconSetChangeEvent } from '../types/events';

/**
 * Database row type for icon_sets table
 */
interface IconSetRow {
  id: string;
  creator_id: string;
  name: string;
  description: string | null;
  icon_style: string | null;
  line_thickness: LineThickness;
  is_public: boolean;
  parent_set_id: string | null;
  copy_count: number;
  like_count: number;
  version: number;
  icons_updated_at: Date;
  created_at: Date;
  updated_at: Date;
}

/**
 * Database row type for icon_set_items table
 */
interface IconItemRow {
  id: string;
  icon_set_id: string;
  key: string;
  name: string;
  description: string;
  svg: string | null;
  source: 'ai-generated' | 'uploaded' | null;
  status: 'pending' | 'generating' | 'generated' | 'failed';
  error_message: string | null;
  sort_order: number;
  created_at: Date;
  generated_at: Date | null;
}

/**
 * Database row type for user_icon_overrides table
 */
interface IconOverrideRow {
  id: string;
  user_id: string;
  icon_set_id: string;
  base_icon_id: string | null;
  key: string;
  name: string | null;
  description: string | null;
  svg: string | null;
  source: 'ai-generated' | 'uploaded' | null;
  is_hidden: boolean;
  is_addition: boolean;
  sort_order: number | null;
  created_at: Date;
  updated_at: Date;
}

/**
 * IconSetRepository - Backend repository for icon set operations
 * Returns data in exact frontend format
 */
export class IconSetRepository extends BaseRepository<IconSet> {
  constructor(options?: RepositoryOptions) {
    super(options);
  }

  /**
   * Publish an SSE event for icon set changes
   * This notifies all connected clients that icons have changed
   */
  private async publishIconSetChangeEvent(
    iconSetId: string,
    operation: 'created' | 'updated' | 'deleted',
  ): Promise<void> {
    // Get the current version and icons for the event
    const [set] = await this.sqlClient<[{ version: number } | undefined]>`
      SELECT version FROM icon_sets WHERE id = ${iconSetId}
    `;

    if (!set && operation !== 'deleted') {
      return;
    }

    // For updated/created, include the icons in the event so clients don't need to refetch
    let icons: Array<{ key: string; nm: string; desc: string; svg: string | null; sort: number }> | undefined;

    if (operation !== 'deleted') {
      const iconRows = await this.sqlClient<Array<{ key: string; name: string; description: string; svg: string | null; sort_order: number }>>`
        SELECT key, name, description, svg, sort_order FROM icon_set_items
        WHERE icon_set_id = ${iconSetId}
        ORDER BY sort_order, key
      `;

      icons = iconRows.map(row => ({
        key: row.key,
        nm: row.name,
        desc: row.description,
        svg: row.svg,
        sort: row.sort_order,
      }));
    }

    const event = createIconSetChangeEvent(
      operation,
      iconSetId,
      {
        id: iconSetId,
        version: set?.version ?? 0,
        icons,
      },
      this.firebaseUid,
      this.correlationId,
    );

    await this.publishEvent(event);
  }

  /**
   * Update the icon set version and icons_updated_at timestamp
   * Called after any icon modification
   */
  private async bumpIconSetVersion(iconSetId: string): Promise<void> {
    await this.sqlClient`
      UPDATE icon_sets
      SET version = version + 1, icons_updated_at = NOW(), updated_at = NOW()
      WHERE id = ${iconSetId}
    `;
  }

  /**
   * Transform database row to frontend IconSet format
   */
  private transformToFrontend(row: IconSetRow, creatorUsername?: string): IconSet {
    return {
      id: row.id,
      creatorId: row.creator_id,
      nm: row.name,
      ...(row.description && { desc: row.description }),
      ...(row.icon_style && { icnStyle: row.icon_style }),
      lineThk: row.line_thickness,
      pub: row.is_public,
      parId: row.parent_set_id,
      cpCnt: row.copy_count,
      likeCnt: row.like_count,
      ver: row.version,
      ...(creatorUsername && { creatorUn: creatorUsername }),
      icnUpd: row.icons_updated_at.toISOString(),
      crt: row.created_at.toISOString(),
      upd: row.updated_at.toISOString(),
    };
  }

  /**
   * Transform database row to lightweight list item format
   */
  private transformToListItem(
    row: IconSetRow & { icon_count?: number; is_mine?: boolean; is_liked?: boolean },
    creatorUsername?: string,
  ): IconSetListItem {
    return {
      id: row.id,
      nm: row.name,
      desc: row.description,
      icnStyle: row.icon_style,
      lineThk: row.line_thickness,
      icnCnt: row.icon_count ?? 0,
      creatorUn: creatorUsername,
      pub: row.is_public,
      cpCnt: row.copy_count,
      likeCnt: row.like_count,
      isMine: row.is_mine,
      isLiked: row.is_liked,
      ver: row.version,
      upd: row.updated_at.toISOString(),
    };
  }

  /**
   * Transform icon item row to frontend format
   */
  private transformIconToFrontend(row: IconItemRow): IconItem {
    return {
      id: row.id,
      setId: row.icon_set_id,
      key: row.key,
      nm: row.name,
      desc: row.description,
      svg: row.svg,
      src: row.source ?? undefined,
      sts: row.status,
      err: row.error_message,
      sort: row.sort_order,
      genAt: row.generated_at?.toISOString(),
      crt: row.created_at.toISOString(),
    };
  }

  /**
   * Transform icon override row to frontend format
   */
  private transformOverrideToFrontend(row: IconOverrideRow): IconOverride {
    return {
      id: row.id,
      userId: row.user_id,
      setId: row.icon_set_id,
      baseId: row.base_icon_id,
      key: row.key,
      nm: row.name,
      desc: row.description,
      svg: row.svg,
      src: row.source,
      isHid: row.is_hidden,
      isAdd: row.is_addition,
      sort: row.sort_order,
      crt: row.created_at.toISOString(),
      upd: row.updated_at.toISOString(),
    };
  }

  // ============================================================================
  // ICON SET CRUD
  // ============================================================================

  /**
   * Get all icon sets for a user
   */
  async findByUserId(userId: string): Promise<IconSetListItem[]> {
    const result = await this.sqlClient<(IconSetRow & { icon_count: string; username: string | null })[]>`
      SELECT
        s.*,
        u.username,
        (SELECT COUNT(*) FROM icon_set_items i WHERE i.icon_set_id = s.id) as icon_count
      FROM icon_sets s
      JOIN users u ON u.id = s.creator_id
      WHERE s.creator_id = ${userId}
      ORDER BY s.updated_at DESC
    `;

    return result.map(row => this.transformToListItem(
      { ...row, icon_count: parseInt(row.icon_count, 10), is_mine: true },
      row.username || undefined,
    ));
  }

  /**
   * Find a single icon set by ID
   */
  async findById(iconSetId: string): Promise<IconSet | null> {
    const [set] = await this.sqlClient<(IconSetRow & { username: string | null })[]>`
      SELECT s.*, u.username
      FROM icon_sets s
      JOIN users u ON u.id = s.creator_id
      WHERE s.id = ${iconSetId}
    `;

    if (!set) return null;

    return this.transformToFrontend(set, set.username || undefined);
  }

  /**
   * Find icon set by ID with user access check
   */
  async findByIdForUser(userId: string, iconSetId: string): Promise<IconSet | null> {
    const [set] = await this.sqlClient<(IconSetRow & { username: string | null })[]>`
      SELECT s.*, u.username
      FROM icon_sets s
      JOIN users u ON u.id = s.creator_id
      WHERE s.id = ${iconSetId}
        AND (s.creator_id = ${userId} OR s.is_public = TRUE)
    `;

    if (!set) return null;

    return this.transformToFrontend(set, set.username || undefined);
  }

  /**
   * Create a new icon set
   */
  async create(userId: string, data: CreateIconSet): Promise<IconSet> {
    const [created] = await this.sqlClient<IconSetRow[]>`
      INSERT INTO icon_sets (
        creator_id, name, description, icon_style, line_thickness
      ) VALUES (
        ${userId},
        ${data.nm},
        ${data.desc || null},
        ${data.icnStyle || null},
        ${data.lineThk || 'thick'}
      )
      RETURNING *
    `;

    return this.transformToFrontend(created);
  }

  /**
   * Update an icon set
   */
  async update(userId: string, iconSetId: string, updates: UpdateIconSet): Promise<IconSet | null> {
    const updateFields: Record<string, unknown> = {};

    if (updates.nm !== undefined) updateFields.name = updates.nm;
    if (updates.desc !== undefined) updateFields.description = updates.desc;
    if (updates.icnStyle !== undefined) updateFields.icon_style = updates.icnStyle;
    if (updates.lineThk !== undefined) updateFields.line_thickness = updates.lineThk;
    if (updates.pub !== undefined) updateFields.is_public = updates.pub;

    if (Object.keys(updateFields).length === 0) {
      return this.findByIdForUser(userId, iconSetId);
    }

    // Build SET clause dynamically
    const setClauses = Object.entries(updateFields)
      .map(([key], idx) => `${key} = $${idx + 3}`)
      .join(', ');
    const values = Object.values(updateFields) as (string | number | boolean | null)[];

    // sql-injection-ignore: setClauses built from validated field names; values are parameterized
    const result = await this.sqlClient.unsafe<IconSetRow[]>(
      `UPDATE icon_sets
       SET ${setClauses}, updated_at = NOW()
       WHERE id = $1 AND creator_id = $2
       RETURNING *`,
      [iconSetId, userId, ...values],
    );

    if (result.length === 0) return null;

    return this.transformToFrontend(result[0]);
  }

  /**
   * Delete an icon set
   */
  async delete(userId: string, iconSetId: string): Promise<boolean> {
    const result = await this.sqlClient`
      DELETE FROM icon_sets
      WHERE id = ${iconSetId} AND creator_id = ${userId}
    `;

    return result.count > 0;
  }

  // ============================================================================
  // ICON ITEMS
  // ============================================================================

  /**
   * Get all icons in a set
   */
  async findIconsBySetId(iconSetId: string): Promise<IconItem[]> {
    const result = await this.sqlClient<IconItemRow[]>`
      SELECT * FROM icon_set_items
      WHERE icon_set_id = ${iconSetId}
      ORDER BY sort_order, key
    `;

    return result.map(row => this.transformIconToFrontend(row));
  }

  /**
   * Get effective icons for a user (base + overrides merged)
   */
  async getEffectiveIcons(userId: string, iconSetId: string): Promise<EffectiveIcon[]> {
    const result = await this.sqlClient<Array<{
      key: string;
      name: string;
      description: string;
      svg: string | null;
      source: string | null;
      status: string;
      sort_order: number | null;
      is_override: boolean;
      is_addition: boolean;
      base_icon_id: string | null;
      override_id: string | null;
      ai_prompt: string | null;
      text_moderated_at: Date | null;
      moderated_at: Date | null;
      moderated_name: string | null;
      moderated_description: string | null;
    }>>`
      SELECT * FROM fn_get_effective_icons(${userId}, ${iconSetId})
    `;

    return result.map(row => ({
      key: row.key,
      nm: row.name,
      desc: row.description,
      svg: row.svg,
      src: row.source,
      sts: row.status,
      sort: row.sort_order,
      isOvr: row.is_override,
      isAdd: row.is_addition,
      baseId: row.base_icon_id,
      ovrId: row.override_id,
      aiPmt: row.ai_prompt,
      txtModAt: row.text_moderated_at?.toISOString() ?? null,
      modAt: row.moderated_at?.toISOString() ?? null,
      modNm: row.moderated_name ?? null,
      modDesc: row.moderated_description ?? null,
    }));
  }

  /**
   * Create an icon in a set
   */
  async createIcon(userId: string, iconSetId: string, data: CreateIcon): Promise<IconItem> {
    // Verify ownership
    const [set] = await this.sqlClient<[{ creator_id: string }]>`
      SELECT creator_id FROM icon_sets WHERE id = ${iconSetId}
    `;

    if (!set || set.creator_id !== userId) {
      throw new Error('Not authorized to add icons to this set');
    }

    // Use upsert to handle existing icons (e.g., default icons that were already generated)
    const [created] = await this.sqlClient<IconItemRow[]>`
      INSERT INTO icon_set_items (
        icon_set_id, key, name, description, sort_order
      ) VALUES (
        ${iconSetId},
        ${data.key},
        ${data.nm},
        ${data.desc},
        ${data.sort ?? 0}
      )
      ON CONFLICT (icon_set_id, key)
      DO UPDATE SET
        name = EXCLUDED.name,
        description = EXCLUDED.description,
        sort_order = EXCLUDED.sort_order
      RETURNING *
    `;

    // Bump version and publish SSE event
    await this.bumpIconSetVersion(iconSetId);
    await this.publishIconSetChangeEvent(iconSetId, 'updated');

    return this.transformIconToFrontend(created);
  }

  /**
   * Update an icon by key
   */
  async updateIconByKey(
    userId: string,
    iconSetId: string,
    iconKey: string,
    updates: UpdateIcon & { svg?: string },
  ): Promise<IconItem | null> {
    // Verify ownership
    const [set] = await this.sqlClient<[{ creator_id: string }]>`
      SELECT creator_id FROM icon_sets WHERE id = ${iconSetId}
    `;

    if (!set || set.creator_id !== userId) {
      throw new Error('Not authorized to update this icon');
    }

    const updateFields: Record<string, unknown> = {};
    let useServerTimestamp = false;

    if (updates.nm !== undefined) updateFields.name = updates.nm;
    if (updates.desc !== undefined) updateFields.description = updates.desc;
    if (updates.sort !== undefined) updateFields.sort_order = updates.sort;
    if (updates.svg !== undefined) {
      updateFields.svg = updates.svg;
      updateFields.source = 'uploaded';
      updateFields.status = 'generated';
      useServerTimestamp = true; // Will add generated_at = NOW() directly in SQL
    }

    if (Object.keys(updateFields).length === 0 && !useServerTimestamp) {
      const [current] = await this.sqlClient<IconItemRow[]>`
        SELECT * FROM icon_set_items WHERE icon_set_id = ${iconSetId} AND key = ${iconKey}
      `;
      return current ? this.transformIconToFrontend(current) : null;
    }

    // Build SET clause dynamically
    const fieldEntries = Object.entries(updateFields);
    const setClauses = fieldEntries
      .map(([key], idx) => `${key} = $${idx + 3}`)
      .join(', ');
    const values = Object.values(updateFields) as (string | number | boolean | null)[];

    // Add server timestamp if needed (not as a parameter, directly in SQL)
    const timestampClause = useServerTimestamp ? ', generated_at = NOW()' : '';
    const fullSetClause = setClauses + timestampClause;

    // sql-injection-ignore: setClauses built from validated field names; values are parameterized
    const result = await this.sqlClient.unsafe<IconItemRow[]>(
      `UPDATE icon_set_items
       SET ${fullSetClause}
       WHERE icon_set_id = $1 AND key = $2
       RETURNING *`,
      [iconSetId, iconKey, ...values],
    );

    if (result.length === 0) return null;

    // Bump version and publish SSE event
    await this.bumpIconSetVersion(iconSetId);
    await this.publishIconSetChangeEvent(iconSetId, 'updated');

    return this.transformIconToFrontend(result[0]);
  }

  /**
   * Upload SVG for an icon
   */
  async uploadIconSvg(
    userId: string,
    iconId: string,
    svg: string,
    isUploaded = true,
  ): Promise<IconItem | null> {
    // Verify ownership through set
    const [icon] = await this.sqlClient<[{ icon_set_id: string }]>`
      SELECT icon_set_id FROM icon_set_items WHERE id = ${iconId}
    `;

    if (!icon) return null;

    const [set] = await this.sqlClient<[{ creator_id: string }]>`
      SELECT creator_id FROM icon_sets WHERE id = ${icon.icon_set_id}
    `;

    if (!set || set.creator_id !== userId) {
      throw new Error('Not authorized to update this icon');
    }

    const [updated] = await this.sqlClient<IconItemRow[]>`
      UPDATE icon_set_items
      SET
        svg = ${svg},
        source = ${isUploaded ? 'uploaded' : 'ai-generated'},
        status = 'generated',
        generated_at = NOW()
      WHERE id = ${iconId}
      RETURNING *
    `;

    if (updated) {
      // Bump version and publish SSE event
      await this.bumpIconSetVersion(icon.icon_set_id);
      await this.publishIconSetChangeEvent(icon.icon_set_id, 'updated');
    }

    return updated ? this.transformIconToFrontend(updated) : null;
  }

  /**
   * Upsert an icon by key (for AI generation)
   */
  async upsertIcon(
    iconSetId: string,
    data: {
      key: string;
      nm: string;
      desc: string;
      svg: string;
      source: 'ai-generated' | 'uploaded';
      status: 'generated' | 'failed';
      errorMessage?: string;
      /** Timestamp when the text prompt passed content moderation */
      textModeratedAt?: Date;
      /** Timestamp when the image passed content moderation */
      moderatedAt?: Date;
      /** The moderated AI prompt (name + description concatenated) */
      moderatedAiPrompt?: string;
    },
  ): Promise<IconItem> {
    // Set generated_at timestamp if status is 'generated'
    const generatedAt = data.status === 'generated' ? new Date() : null;

    const [result] = await this.sqlClient<IconItemRow[]>`
      INSERT INTO icon_set_items (
        icon_set_id, key, name, description, svg, source, status, error_message, generated_at,
        text_moderated_at, moderated_at, moderated_ai_prompt
      ) VALUES (
        ${iconSetId},
        ${data.key},
        ${data.nm},
        ${data.desc},
        ${data.svg},
        ${data.source},
        ${data.status},
        ${data.errorMessage || null},
        ${generatedAt},
        ${data.textModeratedAt || null},
        ${data.moderatedAt || null},
        ${data.moderatedAiPrompt || null}
      )
      ON CONFLICT (icon_set_id, key)
      DO UPDATE SET
        name = EXCLUDED.name,
        description = EXCLUDED.description,
        svg = EXCLUDED.svg,
        source = EXCLUDED.source,
        status = EXCLUDED.status,
        error_message = EXCLUDED.error_message,
        generated_at = CASE WHEN EXCLUDED.status = 'generated' THEN EXCLUDED.generated_at ELSE icon_set_items.generated_at END,
        text_moderated_at = EXCLUDED.text_moderated_at,
        moderated_at = EXCLUDED.moderated_at,
        moderated_ai_prompt = EXCLUDED.moderated_ai_prompt
      RETURNING *
    `;

    // Bump version and publish SSE event
    await this.bumpIconSetVersion(iconSetId);
    await this.publishIconSetChangeEvent(iconSetId, 'updated');

    return this.transformIconToFrontend(result);
  }

  /**
   * Delete an icon by key
   */
  async deleteIconByKey(userId: string, iconSetId: string, iconKey: string): Promise<boolean> {
    // Verify ownership
    const [set] = await this.sqlClient<[{ creator_id: string }]>`
      SELECT creator_id FROM icon_sets WHERE id = ${iconSetId}
    `;

    if (!set || set.creator_id !== userId) {
      throw new Error('Not authorized to delete this icon');
    }

    const result = await this.sqlClient`
      DELETE FROM icon_set_items WHERE icon_set_id = ${iconSetId} AND key = ${iconKey}
    `;

    if (result.count > 0) {
      // Bump version and publish SSE event
      await this.bumpIconSetVersion(iconSetId);
      await this.publishIconSetChangeEvent(iconSetId, 'updated');
    }

    return result.count > 0;
  }

  // ============================================================================
  // USER OVERRIDES
  // ============================================================================

  /**
   * Get user's overrides for an icon set
   */
  async findOverridesBySetId(userId: string, iconSetId: string): Promise<IconOverride[]> {
    const result = await this.sqlClient<IconOverrideRow[]>`
      SELECT * FROM user_icon_overrides
      WHERE user_id = ${userId} AND icon_set_id = ${iconSetId}
      ORDER BY sort_order NULLS LAST, key
    `;

    return result.map(row => this.transformOverrideToFrontend(row));
  }

  /**
   * Create or update a user override
   */
  async upsertOverride(
    userId: string,
    iconSetId: string,
    data: {
      baseId?: string | null;
      key: string;
      nm?: string | null;
      desc?: string | null;
      svg?: string | null;
      src?: 'ai-generated' | 'uploaded' | null;
      isHid?: boolean;
      isAdd?: boolean;
      sort?: number | null;
    },
  ): Promise<IconOverride> {
    const [result] = await this.sqlClient<IconOverrideRow[]>`
      INSERT INTO user_icon_overrides (
        user_id, icon_set_id, base_icon_id, key,
        name, description, svg, source,
        is_hidden, is_addition, sort_order
      ) VALUES (
        ${userId}, ${iconSetId}, ${data.baseId || null}, ${data.key},
        ${data.nm || null}, ${data.desc || null}, ${data.svg || null}, ${data.src || null},
        ${data.isHid ?? false}, ${data.isAdd ?? false}, ${data.sort ?? null}
      )
      ON CONFLICT (user_id, icon_set_id, base_icon_id)
        WHERE base_icon_id IS NOT NULL
      DO UPDATE SET
        name = COALESCE(EXCLUDED.name, user_icon_overrides.name),
        description = COALESCE(EXCLUDED.description, user_icon_overrides.description),
        svg = COALESCE(EXCLUDED.svg, user_icon_overrides.svg),
        source = COALESCE(EXCLUDED.source, user_icon_overrides.source),
        is_hidden = EXCLUDED.is_hidden,
        sort_order = COALESCE(EXCLUDED.sort_order, user_icon_overrides.sort_order),
        updated_at = NOW()
      RETURNING *
    `;

    return this.transformOverrideToFrontend(result);
  }

  /**
   * Delete an override
   */
  async deleteOverride(userId: string, overrideId: string): Promise<boolean> {
    const result = await this.sqlClient`
      DELETE FROM user_icon_overrides
      WHERE id = ${overrideId} AND user_id = ${userId}
    `;

    return result.count > 0;
  }

  /**
   * Hide an icon (create hidden override)
   */
  async hideIcon(userId: string, iconSetId: string, baseIconId: string, key: string): Promise<void> {
    await this.sqlClient`
      INSERT INTO user_icon_overrides (
        user_id, icon_set_id, base_icon_id, key, is_hidden
      ) VALUES (
        ${userId}, ${iconSetId}, ${baseIconId}, ${key}, TRUE
      )
      ON CONFLICT (user_id, icon_set_id, base_icon_id)
        WHERE base_icon_id IS NOT NULL
      DO UPDATE SET is_hidden = TRUE, updated_at = NOW()
    `;
  }

  /**
   * Unhide an icon (remove hidden override)
   */
  async unhideIcon(userId: string, iconSetId: string, baseIconId: string): Promise<void> {
    await this.sqlClient`
      UPDATE user_icon_overrides
      SET is_hidden = FALSE, updated_at = NOW()
      WHERE user_id = ${userId}
        AND icon_set_id = ${iconSetId}
        AND base_icon_id = ${baseIconId}
    `;
  }

  // ============================================================================
  // VERSION & SEARCH
  // ============================================================================

  /**
   * Get icon set version info for caching
   */
  async getVersion(userId: string, iconSetId: string): Promise<IconSetVersion | null> {
    const result = await this.sqlClient<Array<{
      base_version: number;
      user_version: number;
      cache_key: string;
    }>>`
      SELECT * FROM fn_get_icon_set_version(${userId}, ${iconSetId})
    `;

    if (!result || result.length === 0) return null;

    return {
      baseVer: result[0].base_version,
      usrVer: result[0].user_version,
      cacheKey: result[0].cache_key,
    };
  }

  /**
   * Search public icon sets
   */
  async searchPublic(
    query?: string,
    sortBy: 'popular' | 'copies' | 'likes' | 'recent' = 'popular',
    limit = 20,
    offset = 0,
  ): Promise<IconSetListItem[]> {
    const result = await this.sqlClient<Array<{
      id: string;
      name: string;
      description: string | null;
      icon_style: string | null;
      icon_count: string;
      creator_id: string;
      creator_username: string | null;
      copy_count: number;
      like_count: number;
      created_at: Date;
    }>>`
      SELECT * FROM fn_search_public_icon_sets(
        ${query || null},
        ${sortBy},
        ${limit},
        ${offset}
      )
    `;

    return result.map(row => ({
      id: row.id,
      nm: row.name,
      desc: row.description,
      icnStyle: row.icon_style,
      lineThk: 'thick' as const, // Default for search results (function doesn't return this yet)
      icnCnt: parseInt(row.icon_count, 10),
      creatorUn: row.creator_username,
      pub: true,
      cpCnt: row.copy_count,
      likeCnt: row.like_count,
      ver: 1,
      upd: row.created_at.toISOString(),
    }));
  }

  /**
   * Get icon sets for selection (user's own + public)
   */
  async getForSelection(
    userId: string,
    query?: string,
    sortBy: 'popular' | 'copies' | 'likes' = 'popular',
  ): Promise<IconSetListItem[]> {
    const result = await this.sqlClient<Array<{
      id: string;
      name: string;
      description: string | null;
      icon_style: string | null;
      icon_count: string;
      creator_username: string | null;
      copy_count: number;
      like_count: number;
      is_mine: boolean;
      is_liked: boolean;
    }>>`
      SELECT * FROM fn_get_icon_sets_for_selection(
        ${userId},
        ${query || null},
        ${sortBy}
      )
    `;

    return result.map(row => ({
      id: row.id,
      nm: row.name,
      desc: row.description,
      icnStyle: row.icon_style,
      lineThk: 'thick' as const, // Default for selection results (function doesn't return this yet)
      icnCnt: parseInt(row.icon_count, 10),
      creatorUn: row.creator_username,
      pub: !row.is_mine, // Own sets might not be public
      cpCnt: row.copy_count,
      likeCnt: row.like_count,
      isMine: row.is_mine,
      isLiked: row.is_liked,
      ver: 1,
      upd: new Date().toISOString(), // Not returned by function
    }));
  }

  // ============================================================================
  // LIKES & COPY
  // ============================================================================

  /**
   * Like an icon set
   */
  async likeIconSet(userId: string, iconSetId: string): Promise<void> {
    await this.sqlClient`
      INSERT INTO icon_set_likes (user_id, icon_set_id)
      VALUES (${userId}, ${iconSetId})
      ON CONFLICT (user_id, icon_set_id) DO NOTHING
    `;
  }

  /**
   * Unlike an icon set
   */
  async unlikeIconSet(userId: string, iconSetId: string): Promise<void> {
    await this.sqlClient`
      DELETE FROM icon_set_likes
      WHERE user_id = ${userId} AND icon_set_id = ${iconSetId}
    `;
  }

  /**
   * Check if user has liked an icon set
   */
  async hasLiked(userId: string, iconSetId: string): Promise<boolean> {
    const [result] = await this.sqlClient<[{ exists: boolean }]>`
      SELECT EXISTS(
        SELECT 1 FROM icon_set_likes
        WHERE user_id = ${userId} AND icon_set_id = ${iconSetId}
      ) as exists
    `;
    return result?.exists ?? false;
  }

  /**
   * Use (copy) an icon set
   */
  async useIconSet(userId: string, iconSetId: string): Promise<void> {
    await this.sqlClient`
      SELECT fn_use_icon_set(${userId}, ${iconSetId})
    `;
  }

  /**
   * Publish a customized icon set
   */
  async publishIconSet(userId: string, iconSetId: string, newName: string): Promise<string> {
    const result = await this.sqlClient<[{ fn_publish_icon_set: string }]>`
      SELECT fn_publish_icon_set(${userId}, ${iconSetId}, ${newName})
    `;
    return result[0].fn_publish_icon_set;
  }

  /**
   * Count icon sets for a user
   */
  async countByUserId(userId: string): Promise<number> {
    const [result] = await this.sqlClient<[{ count: string }]>`
      SELECT COUNT(*) as count FROM icon_sets WHERE creator_id = ${userId}
    `;
    return parseInt(result?.count ?? '0', 10);
  }
}

// Factory function to create repository with options
export function createIconSetRepository(options?: RepositoryOptions): IconSetRepository {
  return new IconSetRepository(options);
}
