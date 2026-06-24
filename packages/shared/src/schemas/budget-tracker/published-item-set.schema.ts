import { z } from 'zod';
import { PublishedSnapshotSchema } from './item-set.schema';

/**
 * Published item-set schemas (shopping-list + recipes plan, sections 5, 8; D8).
 *
 * Publishing freezes a shopping list or recipe into a price-free, read-only
 * snapshot on the owner's public profile, addressable by a public slug. These
 * schemas are the API boundary for that lifecycle: the publish REQUEST (which
 * source to freeze + the explicit publisher opt-ins), and the published
 * ARTIFACT returned to the owner and read publicly.
 *
 * The frozen content itself is the shared `PublishedSnapshot` (built by
 * `buildPublishSnapshot`), which by construction carries ONLY items by canonical
 * + name + qty + unit + brand + note (plus recipe metadata) and NEVER personal
 * prices or stores (D8). Abbreviated keys match the rest of the budget-tracker
 * schemas.
 */

const isoDate = z.date().or(z.string().transform((val) => new Date(val)));

/**
 * Publish-request body for the entity-scoped publish routes
 * (POST /budgets/:b/lists|recipes/:id/publish). The source id + budget come from
 * the path, so the body carries only the explicit publisher opt-ins.
 * `headlineTotal` is the one publisher-disclosed extra (a rounded total the
 * publisher chooses to show, plan section 6.3): omitted by default so nothing is
 * disclosed unless the user opts in (D8). Re-publishing the same source
 * overwrites its snapshot in place (keeps the slug), so this is the re-publish
 * body too.
 */
export const PublishHeadlineSchema = z.object({
  /** Opt-in rounded headline total to disclose, cents. Off by default (D8). */
  headlineTotal: z.number().int().nonnegative().optional(),
});
export type PublishHeadline = z.infer<typeof PublishHeadlineSchema>;

/**
 * A published artifact as returned to the owner (publish response + the owner's
 * "my published content" list). Carries the public slug + the frozen snapshot +
 * provenance back-links so the UI can show "published from this list/recipe" and
 * offer re-publish / unpublish. No prices, by construction of the snapshot (D8).
 */
export const PublishedItemSetSchema = z.object({
  id: z.string(),
  slug: z.string(),
  kind: z.enum(['list', 'recipe']),
  title: z.string(),
  /** Back-link to the source in the owner's budget (null once the source is gone). */
  srcListId: z.string().nullable(),
  srcRecipeId: z.string().nullable(),
  snapshot: PublishedSnapshotSchema,
  cre: isoDate,
  upd: isoDate,
});
export type PublishedItemSet = z.infer<typeof PublishedItemSetSchema>;

/**
 * The PUBLIC read payload (GET /api/published/:slug, no auth). Deliberately a
 * SUBSET of the owner view: only the slug, kind, title, and the frozen snapshot.
 * It exposes NO owner id, no budget id, and no source ids - a public reader
 * gets the content to view/import and nothing about whose budget it came from.
 */
export const PublicSnapshotViewSchema = z.object({
  slug: z.string(),
  kind: z.enum(['list', 'recipe']),
  title: z.string(),
  snapshot: PublishedSnapshotSchema,
});
export type PublicSnapshotView = z.infer<typeof PublicSnapshotViewSchema>;

/**
 * Clone/import request body (POST /budgets/:b/import; plan section 8, D8). Copies
 * a published snapshot, addressed by its public `slug`, into one of the caller's
 * budgets (the target budget comes from the path). A published LIST clones into a
 * new shopping list; a published RECIPE imports into a new recipe (with
 * instructions + servings + `source_published_id` provenance). Prices then
 * resolve locally in the importer's context (D8) - nothing about the publisher's
 * prices or stores travels in the snapshot, so a fresh importer still gets a
 * useful set that prices up as they scan.
 */
export const ImportSnapshotSchema = z.object({
  /** The public slug of the published list/recipe to import. */
  slug: z.string().min(1).max(120),
});
export type ImportSnapshot = z.infer<typeof ImportSnapshotSchema>;

/**
 * Clone/import result. Identifies what kind of entity was created and its id, so
 * the mobile client can navigate straight to the freshly-imported list/recipe.
 */
export const ImportResultSchema = z.object({
  kind: z.enum(['list', 'recipe']),
  /** The id of the new list or recipe created in the target budget. */
  id: z.string(),
});
export type ImportResult = z.infer<typeof ImportResultSchema>;
