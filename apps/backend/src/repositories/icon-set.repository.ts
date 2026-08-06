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
  TimePeriod,
} from '@my-eb-app/shared/schemas/budget-tracker';
import {
  DEFAULT_CORNER_SMOOTHING,
  DEFAULT_TIME_PERIOD,
} from '@my-eb-app/shared/schemas/budget-tracker';
import { createIconSetChangeEvent } from '../types/events';
import { sanitizeSvg } from '../lib/svg-sanitizer';

/**
 * Database row type for icon_sets table
 * Note: creator_id can be NULL if the creator deleted their account (see migration 065)
 */
interface IconSetRow {
  id: string;
  creator_id: string | null;
  name: string;
  description: string | null;
  icon_style: string | null;
  line_thickness: LineThickness;
  corner_smoothing: number;
  use_defaults: boolean;
  is_public: boolean;
  is_revoked: boolean;
  like_count: number;
  download_count: number;
  icon_count: number;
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
  status: 'pending' | 'generating' | 'generated' | 'failed';
  error_message: string | null;
  created_at: Date;
  generated_at: Date | null;
  creator_user_id: string | null;
  category: string | null;
  tags: string[] | null;
  expanded_description: string | null;
  corner_smoothing: number | null;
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
  is_hidden: boolean;
  is_addition: boolean;
  created_at: Date;
  updated_at: Date;
  category: string | null;
  tags: string[] | null;
}

/**
 * IconSetRepository - Backend repository for icon set operations
 * Returns data in exact frontend format
 *
 * SECURITY MODEL:
 * Icon sets follow an "owned or public" access model:
 * - Creator (creator_id) can always read/write their own icon sets
 * - Public icon sets (is_public=true) are readable by anyone
 * - Revoked icon sets (is_revoked=true) are read-only
 * - fn_user_can_view_icon_set() handles implicit access via shared budgets
 *
 * row-security-ignore: Queries use creator filter, is_public check, or fn_user_can_view_icon_set
 */
export class IconSetRepository extends BaseRepository<IconSet> {
  constructor(options?: RepositoryOptions) {
    super(options);
  }

  /**
   * Publish an SSE event for icon set changes
   * This notifies all connected clients that the icon set has changed
   * Used when icons within a set are modified (added, updated, deleted)
   */
  private async publishIconSetChangeEvent(
    iconSetId: string,
    operation: 'created' | 'updated' | 'deleted',
  ): Promise<void> {
    // For delete, we don't have data to fetch
    if (operation === 'deleted') {
      const event = createIconSetChangeEvent(
        operation,
        iconSetId,
        null,
        this.firebaseUid,
        this.correlationId,
      );
      await this.publishEvent(event);
      return;
    }

    // Fetch the full icon set data for create/update
    // Use LEFT JOIN to handle icon sets where creator was deleted (creator_id = NULL)
    // row-security-ignore: Internal lookup for SSE event publishing - iconSetId already validated by caller
    // row-security-ignore: users table lookup for display name only
    const [set] = await this.sqlClient<
      (IconSetRow & { username: string | null })[]
    >`
      SELECT s.*, u.username
      FROM icon_sets s
      LEFT JOIN users u ON u.id = s.creator_id
      WHERE s.id = ${iconSetId}
    `;

    if (!set) return;

    const iconSetData = this.transformToFrontend(
      set,
      set.username ?? undefined,
    );

    const event = createIconSetChangeEvent(
      operation,
      iconSetId,
      iconSetData,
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
    // row-security-ignore: Internal helper - caller must verify ownership before calling
    await this.sqlClient`
      UPDATE icon_sets
      SET version = version + 1, icons_updated_at = NOW(), updated_at = NOW()
      WHERE id = ${iconSetId}
    `;
  }

  /**
   * Verify user owns the icon set and optionally check if it's not revoked.
   * @param skipRevocationCheck - Set to true to allow operations on revoked icon sets (e.g., publishing)
   * @throws Error if not authorized or if the icon set is revoked (when check is enabled)
   * @returns The icon set metadata if authorized
   */
  private async verifyOwnershipAndNotRevoked(
    userId: string,
    iconSetId: string,
    operation:
      | 'update'
      | 'delete'
      | 'add icons to'
      | 'update icons in'
      | 'delete icons from',
    skipRevocationCheck = false,
  ): Promise<{ creator_id: string; is_revoked: boolean }> {
    // row-security-ignore: This IS the authorization check - verifies user owns the icon set
    const [set] = await this.sqlClient<
      [{ creator_id: string; is_revoked: boolean } | undefined]
    >`
      SELECT creator_id, is_revoked FROM icon_sets WHERE id = ${iconSetId}
    `;

    if (!set || set.creator_id !== userId) {
      throw new Error(`Not authorized to ${operation} this icon set`);
    }

    if (set.is_revoked && !skipRevocationCheck) {
      throw new Error(`Cannot ${operation} a revoked icon set`);
    }

    return set;
  }

  /**
   * Transform database row to frontend IconSet format
   */
  private transformToFrontend(
    row: IconSetRow,
    creatorUsername?: string,
  ): IconSet {
    return {
      id: row.id,
      creatorId: row.creator_id,
      nm: row.name,
      ...(row.description && { desc: row.description }),
      ...(row.icon_style && { icnStyle: row.icon_style }),
      lineThk: row.line_thickness,
      cornerSmoothing: row.corner_smoothing,
      useDef: row.use_defaults,
      pub: row.is_public,
      ...(row.is_revoked && { revoked: true }),
      likeCnt: row.like_count,
      dlCnt: row.download_count,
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
    row: IconSetRow & {
      icon_count?: number;
      is_mine?: boolean;
      is_liked?: boolean;
    },
    creatorUsername?: string,
  ): IconSetListItem {
    return {
      id: row.id,
      nm: row.name,
      desc: row.description,
      icnStyle: row.icon_style,
      lineThk: row.line_thickness,
      cornerSmoothing: row.corner_smoothing,
      useDef: row.use_defaults,
      icnCnt: row.icon_count ?? 0,
      creatorUn: creatorUsername,
      pub: row.is_public,
      likeCnt: row.like_count,
      dlCnt: row.download_count,
      isMine: row.is_mine,
      isLiked: row.is_liked,
      ver: row.version,
      crt: row.created_at.toISOString(),
      upd: row.updated_at.toISOString(),
      ...(row.is_revoked && { revoked: true }),
    };
  }

  /**
   * Guard the shape of preview_icons: it comes straight out of jsonb_agg and
   * a malformed row must degrade to "no preview", never a crash.
   */
  private sanitizePreviewIcons(
    raw: Array<{ id: string; key: string; svg: string }> | null | undefined,
  ): Array<{ id: string; key: string; svg: string }> {
    return Array.isArray(raw)
      ? raw.filter(
          (icon) => typeof icon?.svg === 'string' && icon.svg.length > 0,
        )
      : [];
  }

  /**
   * Transform icon item row to frontend format
   * @param row The database row
   * @param creatorUsername Optional creator username (fetched via JOIN with users table)
   */
  private transformIconToFrontend(
    row: IconItemRow,
    creatorUsername?: string,
  ): IconItem {
    return {
      id: row.id,
      setId: row.icon_set_id,
      key: row.key,
      nm: row.name,
      desc: row.description,
      svg: row.svg,
      sts: row.status,
      err: row.error_message,
      genAt: row.generated_at?.toISOString(),
      crt: row.created_at.toISOString(),
      ...(creatorUsername && { creator: creatorUsername }),
      ...(row.category && { cat: row.category }),
      ...(row.tags && row.tags.length > 0 && { tags: row.tags }),
      ...(row.expanded_description && { expDesc: row.expanded_description }),
      ...(row.corner_smoothing !== null && {
        cornerSmoothing: row.corner_smoothing,
      }),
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
      isHid: row.is_hidden,
      isAdd: row.is_addition,
      crt: row.created_at.toISOString(),
      upd: row.updated_at.toISOString(),
      ...(row.category && { cat: row.category }),
      ...(row.tags && row.tags.length > 0 && { tags: row.tags }),
    };
  }

  // ============================================================================
  // ICON SET CRUD
  // ============================================================================

  /**
   * Get all icon sets for a user
   */
  async findByUserId(userId: string): Promise<IconSetListItem[]> {
    // row-security-ignore: Owned data access - WHERE creator_id = userId
    // row-security-ignore: users table lookup for display name only
    // preview_icons: same first-five-generated-icons aggregation the
    // community search uses (fn_search_public_icon_sets, migration 122), so
    // the picker's "My Icons" rows preview like its Community rows.
    const result = await this.sqlClient<
      (IconSetRow & {
        username: string | null;
        preview_icons: Array<{ id: string; key: string; svg: string }> | null;
      })[]
    >`
      SELECT
        s.*,
        u.username,
        COALESCE(
          (
            SELECT jsonb_agg(
              jsonb_build_object(
                'id', preview.id,
                'key', preview.key,
                'svg', preview.svg
              )
              ORDER BY preview.created_at, preview.id
            )
            FROM (
              SELECT i.id, i.key, i.svg, i.created_at
              FROM icon_set_items i
              WHERE i.icon_set_id = s.id
                AND i.status = 'generated'
                AND i.svg IS NOT NULL
              ORDER BY i.created_at, i.id
              LIMIT 5
            ) AS preview
          ),
          '[]'::jsonb
        ) AS preview_icons
      FROM icon_sets s
      JOIN users u ON u.id = s.creator_id
      WHERE s.creator_id = ${userId}
      ORDER BY s.updated_at DESC
    `;

    // Get user's bookmarks for their icon sets
    let userBookmarks = new Set<string>();
    if (result.length > 0) {
      const iconSetIds = result.map((r) => r.id);
      // toctou-ignore: Read-only enrichment query for UI display - bookmarks don't affect authorization decisions
      const bookmarks = await this.sqlClient<Array<{ icon_set_id: string }>>`
        SELECT icon_set_id FROM icon_set_bookmarks
        WHERE user_id = ${userId} AND icon_set_id = ANY(${iconSetIds})
      `;
      userBookmarks = new Set(bookmarks.map((b) => b.icon_set_id));
    }

    return result.map((row) => ({
      ...this.transformToListItem(
        { ...row, icon_count: row.icon_count ?? 0, is_mine: true },
        row.username || undefined,
      ),
      isBookmarked: userBookmarks.has(row.id),
      previewIcons: this.sanitizePreviewIcons(row.preview_icons),
    }));
  }

  /**
   * Find a single icon set by ID
   * Uses LEFT JOIN to handle icon sets where creator was deleted (creator_id = NULL)
   */
  async findById(iconSetId: string): Promise<IconSet | null> {
    // row-security-ignore: Public read - icon sets viewable by ID for SSE events and internal lookups
    // row-security-ignore: users table lookup for display name only
    const [set] = await this.sqlClient<
      (IconSetRow & { username: string | null })[]
    >`
      SELECT s.*, u.username
      FROM icon_sets s
      LEFT JOIN users u ON u.id = s.creator_id
      WHERE s.id = ${iconSetId}
    `;

    if (!set) return null;

    return this.transformToFrontend(set, set.username || undefined);
  }

  /**
   * Find icon set by ID with user access check
   * Uses fn_user_can_view_icon_set to check implicit access via shared budgets
   * Uses LEFT JOIN to handle icon sets where creator was deleted (creator_id = NULL)
   */
  async findByIdForUser(
    userId: string,
    iconSetId: string,
  ): Promise<IconSet | null> {
    // row-security-ignore: Access controlled by fn_user_can_view_icon_set - checks ownership, public, or shared budget access
    // row-security-ignore: users table lookup for display name only
    const [set] = await this.sqlClient<
      (IconSetRow & { username: string | null })[]
    >`
      SELECT s.*, u.username
      FROM icon_sets s
      LEFT JOIN users u ON u.id = s.creator_id
      WHERE s.id = ${iconSetId}
        AND fn_user_can_view_icon_set(${userId}::uuid, ${iconSetId}::uuid)
    `;

    if (!set) return null;

    return this.transformToFrontend(set, set.username || undefined);
  }

  /**
   * Get icon set with all icons and version info in a single database query
   * Optimized for the GET /api/icon-sets/:id endpoint - reduces 3 DB round-trips to 1
   * Returns null if user doesn't have access to the icon set
   */
  async getIconSetWithIcons(
    userId: string,
    iconSetId: string,
  ): Promise<{
    iconSet: IconSet;
    icons: EffectiveIcon[];
    version: number;
  } | null> {
    // row-security-ignore: fn_get_icon_set_with_icons handles access control internally
    const result = await this.sqlClient<
      Array<{
        // Icon set metadata
        set_id: string | null;
        set_name: string | null;
        set_description: string | null;
        set_icon_style: string | null;
        set_line_thickness: string | null;
        set_corner_smoothing: number | null;
        set_use_defaults: boolean | null;
        set_is_public: boolean | null;
        set_is_revoked: boolean | null;
        set_like_count: number | null;
        set_download_count: number | null;
        set_creator_id: string | null;
        set_creator_username: string | null;
        set_created_at: Date | null;
        set_updated_at: Date | null;
        // Version info
        base_version: number | null;
        user_version: number | null;
        cache_key: string | null;
        // Icon data
        icon_key: string | null;
        icon_name: string | null;
        icon_description: string | null;
        icon_svg: string | null;
        icon_status: string | null;
        icon_is_override: boolean | null;
        icon_is_addition: boolean | null;
        icon_base_id: string | null;
        icon_override_id: string | null;
        icon_text_moderated_at: Date | null;
        icon_moderated_at: Date | null;
        icon_moderated_ai_prompt: string | null;
        icon_creator_user_id: string | null;
        icon_creator_username: string | null;
        icon_created_at: Date | null;
        icon_category: string | null;
        icon_tags: string[] | null;
        icon_expanded_description: string | null;
        icon_corner_smoothing: number | null;
        icon_id: string | null;
        icon_like_count: number | null;
        icon_is_liked: boolean | null;
      }>
    >`
      SELECT * FROM fn_get_icon_set_with_icons(${userId}::uuid, ${iconSetId}::uuid)
    `;

    if (!result || result.length === 0) {
      return null; // No access or icon set doesn't exist
    }

    // First row contains the icon set metadata
    const metadataRow = result[0];
    if (!metadataRow.set_id) {
      return null;
    }

    // Build IconSet from metadata row
    const iconSet: IconSet = {
      id: metadataRow.set_id,
      creatorId: metadataRow.set_creator_id,
      nm: metadataRow.set_name!,
      ...(metadataRow.set_description && { desc: metadataRow.set_description }),
      ...(metadataRow.set_icon_style && {
        icnStyle: metadataRow.set_icon_style,
      }),
      lineThk: metadataRow.set_line_thickness as LineThickness,
      cornerSmoothing:
        metadataRow.set_corner_smoothing ?? DEFAULT_CORNER_SMOOTHING,
      useDef: metadataRow.set_use_defaults ?? false,
      pub: metadataRow.set_is_public ?? false,
      ...(metadataRow.set_is_revoked && { revoked: true }),
      likeCnt: metadataRow.set_like_count ?? 0,
      dlCnt: metadataRow.set_download_count ?? 0,
      ver: metadataRow.base_version ?? 1,
      ...(metadataRow.set_creator_username && {
        creatorUn: metadataRow.set_creator_username,
      }),
      // Note: icons_updated_at not returned by combined function, use updated_at
      icnUpd:
        metadataRow.set_updated_at?.toISOString() ?? new Date().toISOString(),
      crt:
        metadataRow.set_created_at?.toISOString() ?? new Date().toISOString(),
      upd:
        metadataRow.set_updated_at?.toISOString() ?? new Date().toISOString(),
    };

    // Extract icons from remaining rows (skip first row which has null icon_key)
    const icons: EffectiveIcon[] = result
      .filter((row) => row.icon_key !== null)
      .map((row) => ({
        ...(row.icon_id && { id: row.icon_id }),
        key: row.icon_key!,
        nm: row.icon_name!,
        desc: row.icon_description!,
        svg: row.icon_svg,
        sts: row.icon_status!,
        isOvr: row.icon_is_override ?? false,
        isAdd: row.icon_is_addition ?? false,
        baseId: row.icon_base_id,
        ovrId: row.icon_override_id,
        aiPmt: row.icon_moderated_ai_prompt,
        txtModAt: row.icon_text_moderated_at?.toISOString() ?? null,
        modAt: row.icon_moderated_at?.toISOString() ?? null,
        modNm: null,
        modDesc: null,
        creator: row.icon_creator_username ?? null,
        crt: row.icon_created_at?.toISOString() ?? null,
        cat: row.icon_category ?? null,
        tags: row.icon_tags ?? null,
        expDesc: row.icon_expanded_description ?? null,
        cornerSmoothing: row.icon_corner_smoothing ?? null,
        likeCnt: row.icon_like_count ?? 0,
        isLiked: row.icon_is_liked ?? false,
      }));

    return {
      iconSet,
      icons,
      version: metadataRow.base_version ?? 1,
    };
  }

  /**
   * Create a new icon set
   */
  async create(userId: string, data: CreateIconSet): Promise<IconSet> {
    const [created] = await this.sqlClient<IconSetRow[]>`
      INSERT INTO icon_sets (
        creator_id, name, description, icon_style, line_thickness, corner_smoothing, use_defaults
      ) VALUES (
        ${userId},
        ${data.nm},
        ${data.desc || null},
        ${data.icnStyle || null},
        ${data.lineThk || 'thick'},
        ${data.cornerSmoothing ?? DEFAULT_CORNER_SMOOTHING},
        ${data.useDef ?? false}
      )
      RETURNING *
    `;

    return this.transformToFrontend(created);
  }

  /**
   * Update an icon set
   * @throws Error if the icon set is revoked (cannot be modified after revocation, except for publishing)
   */
  async update(
    userId: string,
    iconSetId: string,
    updates: UpdateIconSet,
  ): Promise<IconSet | null> {
    // Allow publishing a revoked icon set (only pub field, nothing else)
    const isPublishOnly =
      updates.pub === true &&
      updates.nm === undefined &&
      updates.desc === undefined &&
      updates.icnStyle === undefined &&
      updates.lineThk === undefined &&
      updates.cornerSmoothing === undefined &&
      updates.useDef === undefined;

    // Verify ownership; skip revocation check if only publishing
    await this.verifyOwnershipAndNotRevoked(
      userId,
      iconSetId,
      'update',
      isPublishOnly,
    );

    const updateFields: Record<string, unknown> = {};

    if (updates.nm !== undefined) updateFields.name = updates.nm;
    if (updates.desc !== undefined) updateFields.description = updates.desc;
    if (updates.icnStyle !== undefined)
      updateFields.icon_style = updates.icnStyle;
    if (updates.lineThk !== undefined)
      updateFields.line_thickness = updates.lineThk;
    if (updates.cornerSmoothing !== undefined)
      updateFields.corner_smoothing = updates.cornerSmoothing;
    if (updates.useDef !== undefined)
      updateFields.use_defaults = updates.useDef;
    if (updates.pub !== undefined) {
      updateFields.is_public = updates.pub;
      // Publishing also revokes edit/delete permissions
      if (updates.pub === true) {
        updateFields.is_revoked = true;
        updateFields.revoked_at = new Date().toISOString();
      }
    }

    if (Object.keys(updateFields).length === 0) {
      return this.findByIdForUser(userId, iconSetId);
    }

    // Build SET clause dynamically
    const setClauses = Object.entries(updateFields)
      .map(([key], idx) => `${key} = $${idx + 3}`)
      .join(', ');
    const values = Object.values(updateFields) as (
      | string
      | number
      | boolean
      | null
    )[];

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
   * Also clears icon_set_id from ALL budgets that reference this icon set (in same transaction)
   * @throws Error if the icon set is revoked (cannot be deleted after revocation)
   */
  async delete(userId: string, iconSetId: string): Promise<boolean> {
    return this.executeInTransaction(async () => {
      // Lock and verify ownership inside transaction to prevent TOCTOU race condition
      // row-security-ignore: This IS the authorization check with FOR UPDATE lock
      const [set] = await this.sqlClient<
        [{ creator_id: string; is_revoked: boolean } | undefined]
      >`
        SELECT creator_id, is_revoked FROM icon_sets
        WHERE id = ${iconSetId}
        FOR UPDATE
      `;

      if (!set || set.creator_id !== userId) {
        throw new Error(
          'Icon set not found or you do not have permission to delete it',
        );
      }
      if (set.is_revoked) {
        throw new Error('Cannot delete a revoked icon set');
      }

      // Clear icon_set_id from ALL budgets using this icon set
      // This handles cases where the icon set was used by shared budgets
      // row-security-ignore: Owner verified above; only nullifying FK reference to prevent orphans
      await this.sqlClient`
        UPDATE budgets
        SET icon_set_id = NULL, updated_at = NOW()
        WHERE icon_set_id = ${iconSetId}
      `;

      // Delete the icon set (cascades to icon_set_items via FK)
      const result = await this.sqlClient`
        DELETE FROM icon_sets
        WHERE id = ${iconSetId} AND creator_id = ${userId}
      `;

      return result.count > 0;
    });
  }

  // ============================================================================
  // ICON ITEMS
  // ============================================================================

  /**
   * Get all icons in a set (sorted alphabetically by name)
   */
  async findIconsBySetId(iconSetId: string): Promise<IconItem[]> {
    // row-security-ignore: Icon items inherit access from parent icon_set - caller must verify access to set
    const result = await this.sqlClient<IconItemRow[]>`
      SELECT * FROM icon_set_items
      WHERE icon_set_id = ${iconSetId}
      ORDER BY name, key
    `;

    return result.map((row) => this.transformIconToFrontend(row));
  }

  /**
   * Get effective icons for a user (base + overrides merged)
   */
  async getEffectiveIcons(
    userId: string,
    iconSetId: string,
  ): Promise<EffectiveIcon[]> {
    // row-security-ignore: fn_get_effective_icons handles access control internally
    const result = await this.sqlClient<
      Array<{
        key: string;
        name: string;
        description: string;
        svg: string | null;
        status: string;
        is_override: boolean;
        is_addition: boolean;
        base_icon_id: string | null;
        override_id: string | null;
        moderated_ai_prompt: string | null;
        text_moderated_at: Date | null;
        moderated_at: Date | null;
        moderated_name: string | null;
        moderated_description: string | null;
        creator_user_id: string | null;
        creator_username: string | null;
        created_at: Date | null;
        category: string | null;
        tags: string[] | null;
        expanded_description: string | null;
        corner_smoothing: number | null;
      }>
    >`
      SELECT * FROM fn_get_effective_icons(${userId}, ${iconSetId})
    `;

    return result.map((row) => ({
      key: row.key,
      nm: row.name,
      desc: row.description,
      svg: row.svg,
      sts: row.status,
      isOvr: row.is_override,
      isAdd: row.is_addition,
      baseId: row.base_icon_id,
      ovrId: row.override_id,
      aiPmt: row.moderated_ai_prompt,
      txtModAt: row.text_moderated_at?.toISOString() ?? null,
      modAt: row.moderated_at?.toISOString() ?? null,
      modNm: row.moderated_name ?? null,
      modDesc: row.moderated_description ?? null,
      creator: row.creator_username ?? null,
      crt: row.created_at?.toISOString() ?? null,
      cat: row.category ?? null,
      tags: row.tags ?? null,
      expDesc: row.expanded_description ?? null,
      cornerSmoothing: row.corner_smoothing ?? null,
    }));
  }

  /**
   * Create an icon in a set
   * @throws Error if the icon set is revoked (cannot add icons after revocation)
   */
  async createIcon(
    userId: string,
    iconSetId: string,
    data: CreateIcon,
  ): Promise<IconItem> {
    // Verify ownership and that the set is not revoked
    await this.verifyOwnershipAndNotRevoked(userId, iconSetId, 'add icons to');

    // Use upsert to handle existing icons (e.g., default icons that were already generated)
    // row-security-ignore: Ownership verified by verifyOwnershipAndNotRevoked above
    const [created] = await this.sqlClient<IconItemRow[]>`
      INSERT INTO icon_set_items (
        icon_set_id, key, name, description, creator_user_id
      ) VALUES (
        ${iconSetId},
        ${data.key},
        ${data.nm},
        ${data.desc},
        ${userId}
      )
      ON CONFLICT (icon_set_id, key)
      DO UPDATE SET
        name = EXCLUDED.name,
        description = EXCLUDED.description,
        creator_user_id = COALESCE(icon_set_items.creator_user_id, EXCLUDED.creator_user_id)
      RETURNING *
    `;

    // Bump version and publish SSE event
    await this.bumpIconSetVersion(iconSetId);
    await this.publishIconSetChangeEvent(iconSetId, 'updated');

    return this.transformIconToFrontend(created);
  }

  /**
   * Update an icon by key
   * @throws Error if the icon set is revoked (cannot update icons after revocation)
   */
  async updateIconByKey(
    userId: string,
    iconSetId: string,
    iconKey: string,
    updates: UpdateIcon & { svg?: string },
  ): Promise<IconItem | null> {
    // Verify ownership and that the set is not revoked
    await this.verifyOwnershipAndNotRevoked(
      userId,
      iconSetId,
      'update icons in',
    );

    const updateFields: Record<string, unknown> = {};
    let useServerTimestamp = false;

    if (updates.nm !== undefined) updateFields.name = updates.nm;
    if (updates.desc !== undefined) updateFields.description = updates.desc;
    if (updates.svg !== undefined) {
      // Sanitize untrusted SVG before persisting (M4 — stored XSS).
      updateFields.svg = sanitizeSvg(updates.svg);
      updateFields.status = 'generated';
      useServerTimestamp = true; // Will add generated_at = NOW() directly in SQL
    }
    if (updates.cat !== undefined) updateFields.category = updates.cat;
    if (updates.tags !== undefined) updateFields.tags = updates.tags;

    if (Object.keys(updateFields).length === 0 && !useServerTimestamp) {
      // row-security-ignore: Ownership verified by verifyOwnershipAndNotRevoked above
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
    const values = Object.values(updateFields) as (
      | string
      | number
      | boolean
      | null
      | string[]
    )[];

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
   * Upsert an icon by key (for AI generation)
   */
  async upsertIcon(
    iconSetId: string,
    data: {
      key: string;
      nm: string;
      desc: string;
      svg: string;
      status: 'generated' | 'failed';
      errorMessage?: string;
      /** Timestamp when the text prompt passed content moderation */
      textModeratedAt?: Date;
      /** Timestamp when the image passed content moderation */
      moderatedAt?: Date;
      /** The moderated AI prompt (name + description concatenated) */
      moderatedAiPrompt?: string;
      /** Icon category (e.g., "Banking & Finance") */
      category?: string;
      /** Search tags for the icon */
      tags?: string[];
      /** AI-expanded visual description for generating variations */
      expandedDescription?: string;
    },
  ): Promise<IconItem> {
    // Set generated_at timestamp if status is 'generated'
    const generatedAt = data.status === 'generated' ? new Date() : null;

    // Sanitize untrusted SVG before persisting (M4 — stored XSS). Sanitizing the
    // inserted value also covers the ON CONFLICT path (it reuses EXCLUDED.svg).
    const sanitizedSvg = sanitizeSvg(data.svg);

    // row-security-ignore: Internal method for AI generation pipeline - caller verifies ownership
    const [result] = await this.sqlClient<IconItemRow[]>`
      INSERT INTO icon_set_items (
        icon_set_id, key, name, description, svg, status, error_message, generated_at,
        text_moderated_at, moderated_at, moderated_ai_prompt, category, tags, expanded_description
      ) VALUES (
        ${iconSetId},
        ${data.key},
        ${data.nm},
        ${data.desc},
        ${sanitizedSvg},
        ${data.status},
        ${data.errorMessage || null},
        ${generatedAt},
        ${data.textModeratedAt || null},
        ${data.moderatedAt || null},
        ${data.moderatedAiPrompt || null},
        ${data.category || null},
        ${data.tags || null},
        ${data.expandedDescription || null}
      )
      ON CONFLICT (icon_set_id, key)
      DO UPDATE SET
        name = EXCLUDED.name,
        description = EXCLUDED.description,
        svg = EXCLUDED.svg,
        status = EXCLUDED.status,
        error_message = EXCLUDED.error_message,
        generated_at = CASE WHEN EXCLUDED.status = 'generated' THEN EXCLUDED.generated_at ELSE icon_set_items.generated_at END,
        text_moderated_at = EXCLUDED.text_moderated_at,
        moderated_at = EXCLUDED.moderated_at,
        moderated_ai_prompt = EXCLUDED.moderated_ai_prompt,
        category = COALESCE(EXCLUDED.category, icon_set_items.category),
        tags = COALESCE(EXCLUDED.tags, icon_set_items.tags),
        expanded_description = COALESCE(EXCLUDED.expanded_description, icon_set_items.expanded_description)
      RETURNING *
    `;

    // Bump version and publish SSE event
    await this.bumpIconSetVersion(iconSetId);
    await this.publishIconSetChangeEvent(iconSetId, 'updated');

    return this.transformIconToFrontend(result);
  }

  /**
   * Delete an icon by key
   * @throws Error if the icon set is revoked (cannot delete icons after revocation)
   */
  async deleteIconByKey(
    userId: string,
    iconSetId: string,
    iconKey: string,
  ): Promise<boolean> {
    // Verify ownership and that the set is not revoked
    await this.verifyOwnershipAndNotRevoked(
      userId,
      iconSetId,
      'delete icons from',
    );

    // row-security-ignore: Ownership verified by verifyOwnershipAndNotRevoked above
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
  async findOverridesBySetId(
    userId: string,
    iconSetId: string,
  ): Promise<IconOverride[]> {
    // row-security-ignore: Owned data access - WHERE user_id = userId
    const result = await this.sqlClient<IconOverrideRow[]>`
      SELECT * FROM user_icon_overrides
      WHERE user_id = ${userId} AND icon_set_id = ${iconSetId}
      ORDER BY name NULLS LAST, key
    `;

    return result.map((row) => this.transformOverrideToFrontend(row));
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
      isHid?: boolean;
      isAdd?: boolean;
      cat?: string | null;
      tags?: string[] | null;
    },
  ): Promise<IconOverride> {
    // Sanitize untrusted SVG before persisting (M4 — stored XSS). Overrides flow
    // back into effective icons, so this is an equally exploitable ingest sink.
    const sanitizedSvg = data.svg ? sanitizeSvg(data.svg) : null;

    // row-security-ignore: User-scoped data - INSERT uses authenticated userId
    const [result] = await this.sqlClient<IconOverrideRow[]>`
      INSERT INTO user_icon_overrides (
        user_id, icon_set_id, base_icon_id, key,
        name, description, svg,
        is_hidden, is_addition, category, tags
      ) VALUES (
        ${userId}, ${iconSetId}, ${data.baseId || null}, ${data.key},
        ${data.nm || null}, ${data.desc || null}, ${sanitizedSvg},
        ${data.isHid ?? false}, ${data.isAdd ?? false},
        ${data.cat || null}, ${data.tags || null}
      )
      ON CONFLICT (user_id, icon_set_id, base_icon_id)
        WHERE base_icon_id IS NOT NULL
      DO UPDATE SET
        name = COALESCE(EXCLUDED.name, user_icon_overrides.name),
        description = COALESCE(EXCLUDED.description, user_icon_overrides.description),
        svg = COALESCE(EXCLUDED.svg, user_icon_overrides.svg),
        is_hidden = EXCLUDED.is_hidden,
        category = COALESCE(EXCLUDED.category, user_icon_overrides.category),
        tags = COALESCE(EXCLUDED.tags, user_icon_overrides.tags),
        updated_at = NOW()
      RETURNING *
    `;

    return this.transformOverrideToFrontend(result);
  }

  /**
   * Delete an override
   */
  async deleteOverride(userId: string, overrideId: string): Promise<boolean> {
    // row-security-ignore: Owned data access - WHERE user_id = userId
    const result = await this.sqlClient`
      DELETE FROM user_icon_overrides
      WHERE id = ${overrideId} AND user_id = ${userId}
    `;

    return result.count > 0;
  }

  /**
   * Hide an icon (create hidden override)
   */
  async hideIcon(
    userId: string,
    iconSetId: string,
    baseIconId: string,
    key: string,
  ): Promise<void> {
    // row-security-ignore: User-scoped data - INSERT uses authenticated userId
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
  async unhideIcon(
    userId: string,
    iconSetId: string,
    baseIconId: string,
  ): Promise<void> {
    // row-security-ignore: Owned data access - WHERE user_id = userId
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
  async getVersion(
    userId: string,
    iconSetId: string,
  ): Promise<IconSetVersion | null> {
    // row-security-ignore: fn_get_icon_set_version handles access control internally
    const result = await this.sqlClient<
      Array<{
        base_version: number;
        user_version: number;
        cache_key: string;
      }>
    >`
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
   * Returns icon sets and total count in a single optimized query
   */
  async searchPublic(
    userId: string,
    query?: string,
    sortBy: 'popular' | 'copies' | 'likes' | 'recent' = 'popular',
    limit = 20,
    offset = 0,
    bookmarkedOnly?: boolean,
    likedOnly?: boolean,
  ): Promise<{ iconSets: IconSetListItem[]; totalCount: number }> {
    // row-security-ignore: fn_search_public_icon_sets only returns public icon sets
    const result = await this.sqlClient<
      Array<{
        id: string;
        name: string;
        description: string | null;
        icon_style: string | null;
        icon_count: number;
        creator_id: string;
        creator_username: string | null;
        like_count: number;
        download_count: number;
        created_at: Date;
        is_liked: boolean;
        is_bookmarked: boolean;
        preview_icons: Array<{ id: string; key: string; svg: string }>;
        total_count: string;
      }>
    >`
      SELECT * FROM fn_search_public_icon_sets(
        ${userId},
        ${query || null},
        ${sortBy},
        ${limit},
        ${offset},
        ${bookmarkedOnly ?? false},
        ${likedOnly ?? false}
      )
    `;

    // Filtering happens inside the function, ahead of its LIMIT and window
    // count. See the matching note in theme.repository.searchPublic.
    const totalCount =
      result.length > 0 ? parseInt(result[0].total_count, 10) : 0;

    const iconSets = result.map((row) => ({
      id: row.id,
      nm: row.name,
      desc: row.description,
      icnStyle: row.icon_style,
      lineThk: 'thick' as const,
      cornerSmoothing: DEFAULT_CORNER_SMOOTHING,
      useDef: false, // Community icon sets don't use defaults
      icnCnt: row.icon_count,
      creatorUn: row.creator_username,
      pub: true,
      likeCnt: row.like_count,
      dlCnt: row.download_count,
      ver: 1,
      crt: row.created_at.toISOString(),
      upd: row.created_at.toISOString(),
      isLiked: row.is_liked,
      isBookmarked: row.is_bookmarked,
      previewIcons: this.sanitizePreviewIcons(row.preview_icons),
    }));

    return { iconSets, totalCount };
  }

  /**
   * Get icon sets for selection (user's own + public)
   */
  async getForSelection(
    userId: string,
    query?: string,
    sortBy: 'popular' | 'likes' = 'popular',
  ): Promise<IconSetListItem[]> {
    // row-security-ignore: fn_get_icon_sets_for_selection returns user's own + public sets
    const result = await this.sqlClient<
      Array<{
        id: string;
        name: string;
        description: string | null;
        icon_style: string | null;
        icon_count: string;
        creator_username: string | null;
        like_count: number;
        is_mine: boolean;
        is_liked: boolean;
      }>
    >`
      SELECT * FROM fn_get_icon_sets_for_selection(
        ${userId},
        ${query || null},
        ${sortBy}
      )
    `;

    const now = new Date().toISOString(); // Fallback when timestamps not returned by function
    return result.map((row) => ({
      id: row.id,
      nm: row.name,
      desc: row.description,
      icnStyle: row.icon_style,
      lineThk: 'thick' as const, // Default for selection results (function doesn't return this yet)
      cornerSmoothing: DEFAULT_CORNER_SMOOTHING, // Default for selection results (function doesn't return this yet)
      useDef: false, // Default for selection results (function doesn't return this yet)
      icnCnt: parseInt(row.icon_count, 10),
      creatorUn: row.creator_username,
      pub: !row.is_mine, // Own sets might not be public
      likeCnt: row.like_count,
      isMine: row.is_mine,
      isLiked: row.is_liked,
      ver: 1,
      crt: now, // Not returned by function
      upd: now, // Not returned by function
    }));
  }

  // ============================================================================
  // LIKES & COPY
  // ============================================================================

  /**
   * Like an icon set
   */
  async likeIconSet(userId: string, iconSetId: string): Promise<void> {
    // row-security-ignore: User-scoped data - INSERT uses authenticated userId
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
    // row-security-ignore: Owned data access - WHERE user_id = userId
    await this.sqlClient`
      DELETE FROM icon_set_likes
      WHERE user_id = ${userId} AND icon_set_id = ${iconSetId}
    `;
  }

  /**
   * Check if user has liked an icon set
   */
  async hasLiked(userId: string, iconSetId: string): Promise<boolean> {
    // row-security-ignore: Owned data access - WHERE user_id = userId
    const [result] = await this.sqlClient<[{ exists: boolean }]>`
      SELECT EXISTS(
        SELECT 1 FROM icon_set_likes
        WHERE user_id = ${userId} AND icon_set_id = ${iconSetId}
      ) as exists
    `;
    return result?.exists ?? false;
  }

  /**
   * Get all icon set IDs that a user has liked
   */
  async getUserLikedIconSetIds(userId: string): Promise<string[]> {
    // row-security-ignore: Owned data access - WHERE user_id = userId
    const result = await this.sqlClient<Array<{ icon_set_id: string }>>`
      SELECT icon_set_id FROM icon_set_likes WHERE user_id = ${userId}
    `;
    return result.map((row) => row.icon_set_id);
  }

  // ============================================================================
  // ICON ITEM LIKE METHODS
  // ============================================================================

  /**
   * Like an individual icon (community icons only)
   */
  async likeIconItem(userId: string, iconItemId: string): Promise<void> {
    // Verify icon belongs to a public icon set before allowing like
    // row-security-ignore: Check is for public content only
    const [icon] = await this.sqlClient<
      [{ icon_set_id: string; is_public: boolean } | undefined]
    >`
      SELECT i.icon_set_id, s.is_public
      FROM icon_set_items i
      JOIN icon_sets s ON s.id = i.icon_set_id
      WHERE i.id = ${iconItemId}
    `;

    if (!icon) {
      throw new Error('Icon not found');
    }
    if (!icon.is_public) {
      throw new Error('Cannot like icons in private icon sets');
    }

    // row-security-ignore: User-scoped data - INSERT uses authenticated userId
    await this.sqlClient`
      INSERT INTO icon_item_likes (user_id, icon_item_id)
      VALUES (${userId}, ${iconItemId})
      ON CONFLICT (user_id, icon_item_id) DO NOTHING
    `;
  }

  /**
   * Unlike an individual icon
   */
  async unlikeIconItem(userId: string, iconItemId: string): Promise<void> {
    // row-security-ignore: Owned data access - WHERE user_id = userId
    await this.sqlClient`
      DELETE FROM icon_item_likes
      WHERE user_id = ${userId} AND icon_item_id = ${iconItemId}
    `;
  }

  /**
   * Check if user has liked an icon
   */
  async hasLikedIconItem(userId: string, iconItemId: string): Promise<boolean> {
    // row-security-ignore: Owned data access - WHERE user_id = userId
    const [result] = await this.sqlClient<[{ exists: boolean }]>`
      SELECT EXISTS(
        SELECT 1 FROM icon_item_likes
        WHERE user_id = ${userId} AND icon_item_id = ${iconItemId}
      ) as exists
    `;
    return result?.exists ?? false;
  }

  // ============================================================================
  // FEATURED CONTENT METHODS (Discover Page)
  // ============================================================================

  /**
   * Get top-liked icons for a time period
   * @param period - 'day', 'week', 'month', or 'year'
   */
  async getTopIcons(
    userId: string,
    period: TimePeriod = DEFAULT_TIME_PERIOD,
    limit: number = 10,
  ): Promise<
    Array<{
      id: string;
      iconSetId: string;
      iconSetName: string;
      key: string;
      name: string;
      svg: string | null;
      likeCnt: number;
      periodLikes: number;
      isLiked: boolean;
      creatorUn: string | null;
    }>
  > {
    // row-security-ignore: Public content query with user-specific isLiked flag
    const rows = await this.sqlClient<
      Array<{
        id: string;
        icon_set_id: string;
        icon_set_name: string;
        key: string;
        name: string;
        svg: string | null;
        like_count: number;
        period_likes: string;
        is_liked: boolean;
        creator_username: string | null;
      }>
    >`
      SELECT * FROM fn_get_top_icons(${userId}, ${period}, ${limit})
    `;

    return rows.map((row) => ({
      id: row.id,
      iconSetId: row.icon_set_id,
      iconSetName: row.icon_set_name,
      key: row.key,
      name: row.name,
      svg: row.svg,
      likeCnt: row.like_count,
      periodLikes: parseInt(row.period_likes, 10),
      isLiked: row.is_liked,
      creatorUn: row.creator_username,
    }));
  }

  /**
   * Get top-liked icon sets for a time period
   * @param period - 'day', 'week', 'month', or 'year'
   */
  async getTopIconSets(
    userId: string,
    period: TimePeriod = DEFAULT_TIME_PERIOD,
    limit: number = 10,
  ): Promise<
    Array<{
      id: string;
      name: string;
      description: string | null;
      iconStyle: string | null;
      iconCount: number;
      likeCnt: number;
      periodLikes: number;
      isLiked: boolean;
      creatorUn: string | null;
      previewIcons: Array<{ id: string; key: string; svg: string }>;
    }>
  > {
    // row-security-ignore: Public content query with user-specific isLiked flag
    const rows = await this.sqlClient<
      Array<{
        id: string;
        name: string;
        description: string | null;
        icon_style: string | null;
        icon_count: number;
        like_count: number;
        period_likes: string;
        is_liked: boolean;
        creator_username: string | null;
        preview_icons: Array<{ id: string; key: string; svg: string }> | null;
      }>
    >`
      SELECT * FROM fn_get_top_icon_sets(${userId}, ${period}, ${limit})
    `;

    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      description: row.description,
      iconStyle: row.icon_style,
      iconCount: row.icon_count,
      likeCnt: row.like_count,
      periodLikes: parseInt(row.period_likes, 10),
      isLiked: row.is_liked,
      creatorUn: row.creator_username,
      previewIcons: this.sanitizePreviewIcons(row.preview_icons),
    }));
  }

  /**
   * Use (copy) an icon set
   */
  async useIconSet(userId: string, iconSetId: string): Promise<void> {
    // row-security-ignore: fn_use_icon_set handles access control internally
    await this.sqlClient`
      SELECT fn_use_icon_set(${userId}, ${iconSetId})
    `;
  }

  /**
   * Publish a customized icon set
   */
  async publishIconSet(
    userId: string,
    iconSetId: string,
    newName: string,
  ): Promise<string> {
    // row-security-ignore: fn_publish_icon_set handles access control internally
    const result = await this.sqlClient<[{ fn_publish_icon_set: string }]>`
      SELECT fn_publish_icon_set(${userId}, ${iconSetId}, ${newName})
    `;
    return result[0].fn_publish_icon_set;
  }

  /**
   * Count icon sets for a user
   */
  async countByUserId(userId: string): Promise<number> {
    // row-security-ignore: Owned data access - WHERE creator_id = userId
    const [result] = await this.sqlClient<[{ count: string }]>`
      SELECT COUNT(*) as count FROM icon_sets WHERE creator_id = ${userId}
    `;
    return parseInt(result?.count ?? '0', 10);
  }

  // ============================================================================
  // USAGE & REVOKE
  // ============================================================================

  /**
   * Get icon set usage by budgets
   * Returns details about which budgets use this icon set
   */
  async getUsage(
    userId: string,
    iconSetId: string,
  ): Promise<{
    totalBudgets: number;
    accessibleBudgets: Array<{ id: string; name: string }>;
    inaccessibleCount: number;
  }> {
    // fn_icon_set_usage RETURNS TABLE, so it has to be selected FROM, not called
    // in the select list. callFunction builds `SELECT fn(...)`, which yields a
    // single composite column; `result[0].total_budgets` was then undefined,
    // parseInt gave NaN, and NaN serialises to null. That is why the route
    // answered `{"totalBudgets": null}` and the "in use" dialogs never opened.
    // row-security-ignore: fn_icon_set_usage handles access control internally
    const result = await this.sqlClient<
      Array<{
        total_budgets: string;
        accessible_budgets: Array<{ id: string; name: string }> | null;
        inaccessible_count: string;
      }>
    >`
      SELECT * FROM fn_icon_set_usage(${userId}, ${iconSetId})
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
   * Check if icon set is revoked
   */
  async isRevoked(iconSetId: string): Promise<boolean> {
    // row-security-ignore: Public metadata check - revocation status is not sensitive
    const [result] = await this.sqlClient<
      [{ is_revoked: boolean } | undefined]
    >`
      SELECT is_revoked FROM icon_sets WHERE id = ${iconSetId}
    `;
    return result?.is_revoked ?? false;
  }

  /**
   * Revoke icon set permissions
   */
  async revoke(userId: string, iconSetId: string): Promise<boolean> {
    // row-security-ignore: fn_revoke_icon_set handles access control internally
    const result = await this.callFunction<boolean>('fn_revoke_icon_set', [
      userId,
      iconSetId,
    ]);
    return result;
  }

  /**
   * Increment download count and return the new count
   */
  async incrementDownloadCount(iconSetId: string): Promise<number> {
    // row-security-ignore: Public counter update - download counts apply to public icon sets only (enforced by caller)
    const [result] = await this.sqlClient<[{ download_count: number }]>`
      UPDATE icon_sets
      SET download_count = download_count + 1
      WHERE id = ${iconSetId}
      RETURNING download_count
    `;
    return result?.download_count ?? 0;
  }

  // ============================================================================
  // PUBLIC PROFILE QUERIES
  // ============================================================================

  /**
   * Find published icon sets created by the given username
   * Used for public profile pages
   */
  async findPublishedByCreatorUsername(
    username: string,
    requestingUserId: string,
  ): Promise<IconSetListItem[]> {
    // row-security-ignore: Public profile query - only returns is_public=TRUE icon sets
    // row-security-ignore: users table lookup for matching by username
    const result = await this.sqlClient<
      Array<{
        id: string;
        name: string;
        description: string | null;
        icon_style: string | null;
        line_thickness: LineThickness;
        corner_smoothing: number;
        is_public: boolean;
        is_revoked: boolean;
        like_count: number;
        download_count: number;
        version: number;
        created_at: Date;
        updated_at: Date;
        icon_count: number;
        creator_username: string | null;
        is_liked: boolean;
      }>
    >`
      SELECT
        s.id,
        s.name,
        s.description,
        s.icon_style,
        s.line_thickness,
        s.corner_smoothing,
        s.is_public,
        s.is_revoked,
        s.like_count,
        s.download_count,
        s.version,
        s.created_at,
        s.updated_at,
        s.icon_count,
        u.username as creator_username,
        EXISTS(
          SELECT 1 FROM icon_set_likes l
          WHERE l.icon_set_id = s.id AND l.user_id = ${requestingUserId}
        ) as is_liked
      FROM icon_sets s
      JOIN users u ON u.id = s.creator_id
      WHERE s.is_public = TRUE
        AND LOWER(u.username) = LOWER(${username})
      ORDER BY s.like_count DESC, s.updated_at DESC
    `;

    return result.map((row) =>
      this.transformToListItem(
        {
          ...row,
          creator_id: '', // Not needed for list items
          icons_updated_at: row.updated_at,
          icon_count: row.icon_count ?? 0,
          use_defaults: false, // Public icon sets don't use defaults
          is_mine: false,
          is_liked: row.is_liked,
        },
        row.creator_username || undefined,
      ),
    );
  }

  /**
   * Alias for likeIconSet (for consistency with profile routes)
   */
  async like(iconSetId: string, userId: string): Promise<void> {
    return this.likeIconSet(userId, iconSetId);
  }

  /**
   * Alias for unlikeIconSet (for consistency with profile routes)
   */
  async unlike(iconSetId: string, userId: string): Promise<void> {
    return this.unlikeIconSet(userId, iconSetId);
  }

  // ============================================================================
  // BOOKMARK METHODS
  // ============================================================================

  /**
   * Bookmark an icon set
   */
  async bookmarkIconSet(userId: string, iconSetId: string): Promise<void> {
    // row-security-ignore: User-scoped data - INSERT uses authenticated userId
    await this.sqlClient`
      INSERT INTO icon_set_bookmarks (user_id, icon_set_id)
      VALUES (${userId}, ${iconSetId})
      ON CONFLICT (user_id, icon_set_id) DO NOTHING
    `;
  }

  /**
   * Remove bookmark from an icon set
   */
  async unbookmarkIconSet(userId: string, iconSetId: string): Promise<void> {
    // row-security-ignore: Owned data access - WHERE user_id = userId
    await this.sqlClient`
      DELETE FROM icon_set_bookmarks
      WHERE user_id = ${userId} AND icon_set_id = ${iconSetId}
    `;
  }

  /**
   * Check if user has bookmarked an icon set
   */
  async hasBookmarkedIconSet(
    userId: string,
    iconSetId: string,
  ): Promise<boolean> {
    // row-security-ignore: Owned data access - WHERE user_id = userId
    const [result] = await this.sqlClient<[{ exists: boolean }]>`
      SELECT EXISTS(
        SELECT 1 FROM icon_set_bookmarks
        WHERE user_id = ${userId} AND icon_set_id = ${iconSetId}
      ) as exists
    `;
    return result?.exists ?? false;
  }

  /**
   * Get all icon set IDs that a user has bookmarked
   */
  async getUserBookmarkedIconSetIds(userId: string): Promise<string[]> {
    // row-security-ignore: Owned data access - WHERE user_id = userId
    const result = await this.sqlClient<Array<{ icon_set_id: string }>>`
      SELECT icon_set_id FROM icon_set_bookmarks WHERE user_id = ${userId}
    `;
    return result.map((row) => row.icon_set_id);
  }

  /**
   * Alias for bookmarkIconSet (for consistency with profile routes)
   */
  async bookmark(iconSetId: string, userId: string): Promise<void> {
    return this.bookmarkIconSet(userId, iconSetId);
  }

  /**
   * Alias for unbookmarkIconSet (for consistency with profile routes)
   */
  async unbookmark(iconSetId: string, userId: string): Promise<void> {
    return this.unbookmarkIconSet(userId, iconSetId);
  }

  // ============================================================================
  // ONBOARDING METHODS
  // ============================================================================

  /**
   * Find a public icon set by name and creator username
   * Used for finding default icon sets during onboarding
   * Note: creator can be NULL if user deleted their account (published icon sets are retained)
   */
  async findPublicByNameAndCreator(
    name: string,
    creatorUsername: string,
  ): Promise<{ id: string } | null> {
    // row-security-ignore: Public icon sets are intentionally world-readable
    const [result] = await this.sqlClient<[{ id: string } | undefined]>`
      SELECT s.id FROM icon_sets s
      LEFT JOIN users u ON u.id = s.creator_id
      WHERE s.name = ${name}
        AND (LOWER(u.username) = LOWER(${creatorUsername}) OR s.creator_id IS NULL)
        AND s.is_public = TRUE
      LIMIT 1
    `;
    return result ?? null;
  }

  /**
   * Get popular public icon sets for onboarding
   * Returns top icon sets sorted by popularity with optional default prioritized first
   */
  async getPopularPublic(
    limit: number,
    defaultIconSetId?: string | null,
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
    const iconSetIdToUse = defaultIconSetId ?? null;

    // row-security-ignore: Public icon sets are intentionally world-readable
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
        s.id,
        s.name,
        s.description,
        s.like_count,
        s.download_count,
        u.username as creator_username
      FROM icon_sets s
      LEFT JOIN users u ON u.id = s.creator_id
      WHERE s.is_public = TRUE
      ORDER BY
        CASE WHEN ${iconSetIdToUse}::uuid IS NOT NULL AND s.id = ${iconSetIdToUse}::uuid THEN 0 ELSE 1 END,
        (s.download_count + s.like_count) DESC,
        s.created_at DESC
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
export function createIconSetRepository(
  options?: RepositoryOptions,
): IconSetRepository {
  return new IconSetRepository(options);
}
