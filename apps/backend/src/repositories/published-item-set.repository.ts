/**
 * Published item-set repository (shopping-list + recipes plan, sections 5, 8;
 * D8). Persists the publish lifecycle for shopping lists and recipes: publish /
 * re-publish-in-place / unpublish, plus the public read by slug and the owner's
 * "my published content" listing.
 *
 * Security model:
 *   - Publish reads the SOURCE list/recipe + its items through the SAME atomic
 *     budget_access RLS the rest of the feature uses (owner/edit only), so a
 *     snapshot can only be built from data the caller is authorized to read. The
 *     read + the snapshot insert happen in ONE transaction so the source cannot
 *     change underneath us.
 *   - The stored snapshot is the price-free `PublishedSnapshot` from the shared
 *     `buildPublishSnapshot` primitive, which by construction drops personal
 *     prices and stores (D8). Nothing sensitive is persisted here.
 *   - Owner-scoped rows: unpublish and the owner listing filter on
 *     `owner_user_id = pgUserId`. The public read filters by slug ONLY and
 *     returns a subset that exposes no owner/budget identity.
 *
 * pgUserId is used for ALL DB ownership checks; firebaseUid is for SSE only and
 * is never needed here (publishing is not a collaborative real-time mutation).
 */

import { BaseRepository, type RepositoryOptions } from './base.repository';
import {
  buildPublishSnapshot,
  type SnapshotMetadata,
} from '../services/shopping/item-set.service';
import { publishedImagePaths } from '../services/shopping/recipe-image.service';
import { enqueueStorageDeletions } from './storage-deletion.repository';
import type {
  ItemSetEntry,
  PublishedSnapshot,
  PublishedSnapshotImage,
  PublishedItemSet,
  PublicSnapshotView,
} from '@my-eb-app/shared/schemas/budget-tracker';

/**
 * What a publish produced, plus the photo ids the CALLER still has to copy.
 *
 * The row and the object copies cannot both be transactional: the published id
 * names the destination path, and on a first publish it does not exist until the
 * insert commits. So the transaction owns everything reversible (the snapshot,
 * and the enqueued deletion of copies this publish retired) and the route does
 * the byte copying afterwards, the same split the receipt upload path uses.
 *
 * A copy that fails after the commit leaves a published recipe whose photos do
 * not serve until the owner publishes again, which is idempotent and re-copies.
 * That is the honest trade: the alternative orderings either hold a row lock
 * across network I/O, or publish nothing when one photo fails to copy.
 */
export interface PublishOutcome {
  published: PublishedItemSet;
  /** Source photos to copy into the published prefix. Empty for a list. */
  imagesToCopy: PublishedSnapshotImage[];
  /** The source recipe id the photos are copied FROM (null for a list). */
  sourceRecipeId: string | null;
  /** The budget the source photos live under (for path derivation). */
  sourceBudgetId: string;
}

interface PublishedRow {
  id: string;
  owner_user_id: string;
  source_budget_id: string | null;
  source_list_id: string | null;
  source_recipe_id: string | null;
  kind: 'list' | 'recipe';
  slug: string;
  title: string;
  // A jsonb column: a tagged-template query returns it parsed, but `unsafe()`
  // (and some driver paths) return the raw string - parse defensively, like the
  // theme repository does for `theme_data`.
  snapshot: PublishedSnapshot | string;
  created_at: Date;
  updated_at: Date;
}

/** Parse a jsonb snapshot column that may arrive as an object or a JSON string. */
function parseSnapshot(value: PublishedSnapshot | string): PublishedSnapshot {
  return typeof value === 'string'
    ? (JSON.parse(value) as PublishedSnapshot)
    : value;
}

/** Source list header + its entries, read under RLS for snapshotting. */
interface ListSource {
  title: string;
  budgetId: string;
  entries: ItemSetEntry[];
}

/** Source recipe header + its entries + metadata, read under RLS. */
interface RecipeSource {
  title: string;
  budgetId: string;
  entries: ItemSetEntry[];
  metadata: SnapshotMetadata;
  images: PublishedSnapshotImage[];
}

function rowToPublished(row: PublishedRow): PublishedItemSet {
  return {
    id: row.id,
    slug: row.slug,
    kind: row.kind,
    title: row.title,
    srcListId: row.source_list_id,
    srcRecipeId: row.source_recipe_id,
    snapshot: parseSnapshot(row.snapshot),
    cre: row.created_at,
    upd: row.updated_at,
  };
}

/**
 * URL-safe slug from a title: lowercase, alphanumerics + single hyphens, capped.
 * A short random suffix keeps slugs unique and unguessable (the snapshot is
 * public, so the slug should not be a trivially-enumerable id). Empty/symbol
 * titles fall back to 'list'/'recipe'-style 'item'.
 */
function slugify(title: string): string {
  const base = title
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  const stem = base || 'item';
  const suffix = Math.random().toString(36).slice(2, 8);
  return `${stem}-${suffix}`;
}

export class PublishedItemSetRepository extends BaseRepository<PublishedItemSet> {
  constructor(options?: RepositoryOptions) {
    super(options);
  }

  /**
   * Publish (or re-publish in place) a shopping list. Verifies edit access to
   * the source list, reads its items, freezes a price-free snapshot, and upserts
   * by source list id so re-publishing overwrites the existing snapshot and
   * keeps its slug. Returns null when the list is missing or not edit-accessible.
   */
  async publishList(
    pgUserId: string,
    budgetId: string,
    listId: string,
    opts: { headlineTotal?: number } = {},
  ): Promise<PublishOutcome | null> {
    return this.executeInTransaction(async () => {
      const source = await this.readListSource(pgUserId, budgetId, listId);
      if (!source) return null;
      const snapshot = buildPublishSnapshot(
        'list',
        source.title,
        source.entries,
        {
          ...(opts.headlineTotal !== undefined && {
            headlineTotal: opts.headlineTotal,
          }),
        },
      );
      const published = await this.upsertSnapshot(pgUserId, budgetId, {
        kind: 'list',
        listId,
        recipeId: null,
        title: source.title,
        snapshot,
      });
      // A list has no photos, so nothing to copy - and nothing to retire, since
      // it can never have published any.
      return {
        published,
        imagesToCopy: [],
        sourceRecipeId: null,
        sourceBudgetId: budgetId,
      };
    });
  }

  /**
   * Publish (or re-publish in place) a recipe. Same contract as `publishList`;
   * the snapshot carries the recipe metadata (instructions/servings/times/
   * source url) but still no prices (D8). Upserts by source recipe id.
   */
  async publishRecipe(
    pgUserId: string,
    budgetId: string,
    recipeId: string,
    opts: { headlineTotal?: number } = {},
  ): Promise<PublishOutcome | null> {
    return this.executeInTransaction(async () => {
      const source = await this.readRecipeSource(pgUserId, budgetId, recipeId);
      if (!source) return null;
      const snapshot = buildPublishSnapshot(
        'recipe',
        source.title,
        source.entries,
        {
          ...source.metadata,
          ...(opts.headlineTotal !== undefined && {
            headlineTotal: opts.headlineTotal,
          }),
          images: source.images,
        },
      );
      const published = await this.upsertSnapshot(pgUserId, budgetId, {
        kind: 'recipe',
        listId: null,
        recipeId,
        title: source.title,
        snapshot,
      });
      return {
        published,
        imagesToCopy: source.images,
        sourceRecipeId: recipeId,
        sourceBudgetId: budgetId,
      };
    });
  }

  /**
   * Unpublish by published-artifact id. Owner-scoped: deletes only a row owned
   * by this user. Idempotent: a second unpublish (or an unknown id) is a no-op
   * returning false, mirroring the idempotent-delete contract (D15).
   */
  async unpublish(pgUserId: string, publishedId: string): Promise<boolean> {
    return this.executeInTransaction(async () => {
      const [row] = await this.sqlClient<
        Array<{ id: string; snapshot: PublishedSnapshot | string }>
      >`
        DELETE FROM published_item_sets
        WHERE id = ${publishedId}::uuid
          AND owner_user_id = ${pgUserId}::uuid
        RETURNING id, snapshot
      `;
      if (!row) return false;
      // The published copies are this row's alone (decision 8: copies, never
      // references), so removing the row makes every one of them garbage. This
      // enqueues on the SAME transaction client as the delete, so an aborted
      // unpublish never queues a deletion and a committed one always records it.
      // Deleting inline instead would orphan the objects whenever Storage was
      // briefly unavailable, with the row already gone to point at them.
      await this.enqueuePublishedImages(row.id, imageIdsOf(row.snapshot));
      return true;
    });
  }

  /** The owner's published content, newest first (for their profile / manage UI). */
  async listOwn(pgUserId: string): Promise<PublishedItemSet[]> {
    const rows = await this.sqlClient<PublishedRow[]>`
      SELECT * FROM published_item_sets
      WHERE owner_user_id = ${pgUserId}::uuid
      ORDER BY created_at DESC
    `;
    return rows.map(rowToPublished);
  }

  /**
   * Public read by slug (NO auth). Returns a deliberately narrow view: slug,
   * kind, title, and the frozen snapshot only - no owner id, budget id, or
   * source ids. Null when the slug does not exist.
   */
  async getPublicBySlug(slug: string): Promise<PublicSnapshotView | null> {
    // row-security-ignore: public published snapshots are intentionally world-
    // readable by slug (plan section 8, D8); the snapshot is price/store-free by
    // construction and the SELECT returns no owner/budget identity.
    const [row] = await this.sqlClient<
      Array<Pick<PublishedRow, 'slug' | 'kind' | 'title' | 'snapshot'>>
    >`
      SELECT slug, kind, title, snapshot
      FROM published_item_sets
      WHERE slug = ${slug}
    `;
    if (!row) return null;
    return {
      slug: row.slug,
      kind: row.kind,
      title: row.title,
      snapshot: parseSnapshot(row.snapshot),
    };
  }

  /**
   * Read a snapshot by slug ALONG WITH the published row's id. Like
   * `getPublicBySlug` this is keyed by the public slug only (published content
   * is world-readable and world-importable), but it also returns the row id.
   *
   * Two callers need that id for different reasons, which is why it is one
   * method and not two copies of the same query:
   *  - import records `source_published_id` provenance (D8);
   *  - the public photo serve route derives the object path from it, since the
   *    published copies live under `published/{publishedId}/` (decision 8).
   *
   * Still price/store-free, and it exposes no owner/budget identity beyond the
   * publish id itself. Null when the slug does not exist.
   */
  async getBySlugWithId(
    slug: string,
  ): Promise<{ id: string; snapshot: PublishedSnapshot } | null> {
    // row-security-ignore: published snapshots are world-importable by slug (plan
    // section 8, D8); the SELECT returns only the publish id + the price-free
    // snapshot, no owner/budget/source identity.
    const [row] = await this.sqlClient<
      Array<Pick<PublishedRow, 'id' | 'snapshot'>>
    >`
      SELECT id, snapshot
      FROM published_item_sets
      WHERE slug = ${slug}
    `;
    if (!row) return null;
    return { id: row.id, snapshot: parseSnapshot(row.snapshot) };
  }

  // --- internals (run inside the publish transaction) ----------------------

  /** Read a list header + entries under edit-level RLS, or null. */
  private async readListSource(
    pgUserId: string,
    budgetId: string,
    listId: string,
  ): Promise<ListSource | null> {
    const [list] = await this.sqlClient<Array<{ name: string }>>`
      SELECT sl.name FROM shopping_lists sl
      INNER JOIN budget_access ba ON ba.budget_id = sl.budget_id
      WHERE sl.id = ${listId}::uuid AND sl.budget_id = ${budgetId}::uuid
        AND ba.shared_with_user_id = ${pgUserId}::uuid
        AND ba.accepted_at IS NOT NULL
        AND ba.permission IN ('edit', 'owner')
      FOR UPDATE OF sl
    `;
    if (!list) return null;

    const items = await this.sqlClient<
      Array<{
        product_canonical: string | null;
        name: string;
        raw_input: string | null;
        brand: string | null;
        quantity: number | string | null;
        unit: string | null;
        category_hint: string | null;
        note: string | null;
      }>
    >`
      SELECT product_canonical, name, raw_input, brand, quantity, unit,
             category_hint, note
      FROM shopping_list_items
      WHERE list_id = ${listId}::uuid AND budget_id = ${budgetId}::uuid
      ORDER BY sort_order, created_at
    `;
    return {
      title: list.name,
      budgetId,
      entries: items.map((i) => ({
        ...(i.product_canonical && { prod: i.product_canonical }),
        nm: i.name,
        ...(i.raw_input && { raw: i.raw_input }),
        ...(i.brand && { brand: i.brand }),
        qty: i.quantity == null ? 1 : Number(i.quantity),
        ...(i.unit && { unit: i.unit }),
        ...(i.category_hint && { catHint: i.category_hint }),
        ...(i.note && { note: i.note }),
      })),
    };
  }

  /** Read a recipe header + ingredients + metadata under edit-level RLS, or null. */
  private async readRecipeSource(
    pgUserId: string,
    budgetId: string,
    recipeId: string,
  ): Promise<RecipeSource | null> {
    const [recipe] = await this.sqlClient<
      Array<{
        title: string;
        instructions: string | null;
        servings: number | null;
        prep_minutes: number | null;
        cook_minutes: number | null;
        source_url: string | null;
      }>
    >`
      SELECT r.title, r.instructions, r.servings, r.prep_minutes,
             r.cook_minutes, r.source_url
      FROM recipes r
      INNER JOIN budget_access ba ON ba.budget_id = r.budget_id
      WHERE r.id = ${recipeId}::uuid AND r.budget_id = ${budgetId}::uuid
        AND ba.shared_with_user_id = ${pgUserId}::uuid
        AND ba.accepted_at IS NOT NULL
        AND ba.permission IN ('edit', 'owner')
      FOR UPDATE OF r
    `;
    if (!recipe) return null;

    const ingredients = await this.sqlClient<
      Array<{
        product_canonical: string | null;
        name: string;
        raw_input: string | null;
        brand: string | null;
        quantity: number | string | null;
        unit: string | null;
        category_hint: string | null;
        note: string | null;
      }>
    >`
      SELECT product_canonical, name, raw_input, brand, quantity, unit,
             category_hint, note
      FROM recipe_ingredients
      WHERE recipe_id = ${recipeId}::uuid AND budget_id = ${budgetId}::uuid
      ORDER BY sort_order, created_at
    `;
    // Photos travel with the recipe (decision 4). Read inside the SAME
    // transaction as the header lock, so the set that goes into the snapshot is
    // the set that existed at publish time and a concurrent upload or delete
    // cannot leave the snapshot describing photos that were never copied.
    const photos = await this.sqlClient<
      Array<{
        id: string;
        sort_order: number;
        is_primary: boolean;
        width: number;
        height: number;
      }>
    >`
      SELECT id, sort_order, is_primary, width, height
      FROM recipe_images
      WHERE recipe_id = ${recipeId}::uuid AND budget_id = ${budgetId}::uuid
      ORDER BY sort_order, created_at
    `;

    return {
      title: recipe.title,
      budgetId,
      images: photos.map((p) => ({
        id: p.id,
        sort: p.sort_order,
        prim: p.is_primary,
        w: p.width,
        h: p.height,
      })),
      entries: ingredients.map((i) => ({
        ...(i.product_canonical && { prod: i.product_canonical }),
        nm: i.name,
        ...(i.raw_input && { raw: i.raw_input }),
        ...(i.brand && { brand: i.brand }),
        qty: i.quantity == null ? 1 : Number(i.quantity),
        ...(i.unit && { unit: i.unit }),
        ...(i.category_hint && { catHint: i.category_hint }),
        ...(i.note && { note: i.note }),
      })),
      metadata: {
        // Legal guardrail (plan 8.5): functional content only. Instructions are
        // the steps (a procedure, uncopyrightable); the descriptive headnote is
        // never stored in our model, so nothing protected travels into the snapshot.
        ...(recipe.instructions != null && {
          instructions: recipe.instructions,
        }),
        ...(recipe.servings != null && { servings: recipe.servings }),
        ...(recipe.prep_minutes != null && {
          prepMinutes: recipe.prep_minutes,
        }),
        ...(recipe.cook_minutes != null && {
          cookMinutes: recipe.cook_minutes,
        }),
        ...(recipe.source_url != null && { sourceUrl: recipe.source_url }),
      },
    };
  }

  /**
   * Upsert the snapshot for a source. If a snapshot already exists for this
   * source list/recipe, overwrite it in place (re-publish, keep the slug);
   * otherwise insert a new row with a fresh unique slug, retrying on the (rare)
   * slug collision. Runs inside the publish transaction.
   */
  private async upsertSnapshot(
    pgUserId: string,
    budgetId: string,
    s: {
      kind: 'list' | 'recipe';
      listId: string | null;
      recipeId: string | null;
      title: string;
      snapshot: PublishedSnapshot;
    },
  ): Promise<PublishedItemSet> {
    // Postgres.js serializes a passed object to jsonb via `.json()` (the clean
    // path the theme repo uses on insert); no manual stringify + cast. A fresh
    // wrapper per query (the UPDATE, then each retried INSERT) avoids reusing one
    // parameter object across executions.
    const snap = () =>
      this.sqlClient.json(
        s.snapshot as unknown as Parameters<typeof this.sqlClient.json>[0],
      );

    // Re-publish in place: overwrite the owner's existing snapshot for this source.
    const sourceCol = s.kind === 'list' ? 'source_list_id' : 'source_recipe_id';
    const sourceId = s.kind === 'list' ? s.listId : s.recipeId;

    // The PREVIOUS snapshot, read under a row lock in this same transaction, so
    // the photo ids about to be overwritten are known before they are gone.
    // Postgres cannot return the OLD row from an UPDATE, and reading it without
    // the lock would be the check-then-act this project bans: two concurrent
    // re-publishes could each miss the other's copies and strand them forever.
    const [prior] = await this.sqlClient<
      Array<{ id: string; snapshot: PublishedSnapshot | string }>
    >`
      SELECT id, snapshot FROM published_item_sets
      WHERE owner_user_id = ${pgUserId}::uuid
        AND ${this.sqlClient(sourceCol)} = ${sourceId}::uuid
      FOR UPDATE
    `;

    const [existing] = await this.sqlClient<PublishedRow[]>`
      UPDATE published_item_sets
      SET title = ${s.title}, snapshot = ${snap()},
          source_budget_id = ${budgetId}::uuid
      WHERE owner_user_id = ${pgUserId}::uuid
        AND ${this.sqlClient(sourceCol)} = ${sourceId}::uuid
      RETURNING *
    `;
    if (existing) {
      // Republishing REPLACES the published object set (decision 8). A photo the
      // publisher deleted since the last publish still has its published copy,
      // and nothing else will ever reference it, so it is retired here rather
      // than left for the sweep: the sweep keys on the published ROW existing,
      // which it still does, so it would never collect these.
      const kept = new Set(imageIdsOf(s.snapshot));
      const retired = imageIdsOf(prior?.snapshot).filter((id) => !kept.has(id));
      await this.enqueuePublishedImages(existing.id, retired);
      return rowToPublished(existing);
    }

    // First publish: insert with a fresh slug, retry a slug collision.
    for (let attempt = 0; attempt < 5; attempt++) {
      const slug = slugify(s.title);
      try {
        const [row] = await this.sqlClient<PublishedRow[]>`
          INSERT INTO published_item_sets
            (owner_user_id, source_budget_id, source_list_id, source_recipe_id,
             kind, slug, title, snapshot)
          VALUES
            (${pgUserId}::uuid, ${budgetId}::uuid, ${s.listId}::uuid,
             ${s.recipeId}::uuid, ${s.kind}, ${slug}, ${s.title},
             ${snap()})
          RETURNING *
        `;
        return rowToPublished(row);
      } catch (err) {
        if (isSlugCollision(err) && attempt < 4) continue;
        throw err;
      }
    }
    // Unreachable: the loop returns or throws. Satisfies the type checker.
    throw new Error('Failed to allocate a unique slug');
  }

  /**
   * Enqueue the published copies of these photos for durable deletion, on the
   * caller's transaction client so the queue row and the snapshot change commit
   * together.
   */
  private async enqueuePublishedImages(
    publishedId: string,
    imageIds: string[],
  ): Promise<void> {
    if (imageIds.length === 0) return;
    await enqueueStorageDeletions(
      this.sqlClient,
      imageIds.flatMap((id) => {
        const paths = publishedImagePaths(publishedId, id);
        return [paths.imagePath, paths.thumbnailPath];
      }),
    );
  }
}

/**
 * The photo ids a snapshot carries: none for a list, none for a snapshot
 * published before photos existed, and none for an absent row.
 *
 * Tolerates a missing snapshot on purpose. Every caller is on a delete or
 * overwrite path, where the question is only "what else has to be cleaned up",
 * and throwing there would fail an unpublish over a row shape rather than over
 * anything the user did.
 */
function imageIdsOf(
  snapshot: PublishedSnapshot | string | null | undefined,
): string[] {
  if (snapshot == null) return [];
  return (parseSnapshot(snapshot).images ?? []).map((i) => i.id);
}

/** A unique-violation on the slug index (Postgres 23505). */
function isSlugCollision(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as { code?: string }).code === '23505'
  );
}

export function createPublishedItemSetRepository(
  options?: RepositoryOptions,
): PublishedItemSetRepository {
  return new PublishedItemSetRepository(options);
}
