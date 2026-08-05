/**
 * schema.org JSON-LD emitter for published snapshots (shopping-list + recipes
 * plan, sections 8, 8.5; D10). Publishing adopts schema.org/Recipe (serialized
 * as JSON-LD) as the public interchange + portability format: a published recipe
 * emits the same `recipeIngredient` / `recipeInstructions` / `recipeYield` /
 * `prepTime` / `cookTime` shape Google rich-results and `recipe-scrapers` read,
 * and our own URL importer (`recipe-import.service`) round-trips back from. A
 * published list emits a plain schema.org `ItemList`.
 *
 * Pure and DB-free (the route serves it directly), and price-free by
 * construction: it reads only the public `PublishedSnapshot`, which already
 * carries items + functional metadata and NEVER prices or stores (D8). The
 * functional content is uncopyrightable facts/procedures (ingredients + steps,
 * plan 8.5 legal guardrail); we never store or emit the descriptive headnote.
 *
 * PHOTOS ARE EMITTED (recipe photos plan, assumption A3, decided 2026-08-02).
 * This file previously said "we never store or emit ... source photos", which
 * was true when nothing could attach one. A published recipe now carries the
 * publisher's own photos, which are already public on the same page, so `image`
 * is emitted and is a real SEO win for published recipes. The distinction that
 * still holds is the one that matters legally: we emit the publisher's OWN
 * photographs, never a photo scraped from the source a recipe was imported from.
 */

import type {
  PublicSnapshotView,
  PublishedSnapshot,
} from '@my-eb-app/shared/schemas/budget-tracker';

type SnapshotItem = PublishedSnapshot['items'][number];

/** A minimal schema.org JSON-LD document (an object whose shape varies by type). */
export type JsonLdDocument = Record<string, unknown>;

/**
 * Serialize a published snapshot view to a schema.org JSON-LD document: a
 * `Recipe` for a recipe, an `ItemList` for a list. The output is a portable,
 * machine-readable representation a recipe site or our own importer can consume.
 */
export function snapshotToJsonLd(
  view: PublicSnapshotView,
  /** Absolute origin for photo URLs. Omit to leave `image` off entirely. */
  baseUrl?: string,
): JsonLdDocument {
  return view.kind === 'recipe'
    ? recipeJsonLd(view.snapshot, view.slug, baseUrl)
    : listJsonLd(view.snapshot);
}

/**
 * The public URLs of a published recipe's photos, primary first.
 *
 * Primary first because schema.org treats the first `image` as the preferred
 * one, and the primary is exactly the photo the publisher chose to represent the
 * dish. Only the full-size variant: a 320px thumbnail is below what rich results
 * accept and would misrepresent the available resolution.
 *
 * Returns an empty array without a base URL, so the caller decides whether an
 * absolute URL is available rather than this emitting a relative one a scraper
 * cannot resolve.
 */
function photoUrls(
  snapshot: PublishedSnapshot,
  slug: string,
  baseUrl: string | undefined,
): string[] {
  if (!baseUrl) return [];
  const images = snapshot.images ?? [];
  return [...images]
    .sort((a, b) => Number(b.prim) - Number(a.prim) || a.sort - b.sort)
    .map(
      (i) =>
        `${baseUrl}/api/published/${encodeURIComponent(slug)}/images/${i.id}/image`,
    );
}

/** schema.org/Recipe from a recipe snapshot (functional content only, D10). */
function recipeJsonLd(
  snapshot: PublishedSnapshot,
  slug: string,
  baseUrl: string | undefined,
): JsonLdDocument {
  const doc: JsonLdDocument = {
    '@context': 'https://schema.org',
    '@type': 'Recipe',
    name: snapshot.title,
    recipeIngredient: snapshot.items.map(ingredientLine),
  };
  // recipeInstructions: emit HowToStep[] (the structured form Google prefers),
  // splitting the stored newline-joined steps the importer flattened them into.
  if (snapshot.instructions !== undefined) {
    const steps = snapshot.instructions
      .split('\n')
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
    if (steps.length > 0) {
      doc.recipeInstructions = steps.map((text) => ({
        '@type': 'HowToStep',
        text,
      }));
    }
  }
  if (snapshot.servings !== undefined) {
    doc.recipeYield = `${snapshot.servings}`;
  }
  if (snapshot.prepMinutes !== undefined) {
    doc.prepTime = isoDuration(snapshot.prepMinutes);
  }
  if (snapshot.cookMinutes !== undefined) {
    doc.cookTime = isoDuration(snapshot.cookMinutes);
  }
  if (snapshot.sourceUrl !== undefined) {
    // Provenance/attribution (plan 8.5): link back to where the recipe came from.
    doc.isBasedOn = snapshot.sourceUrl;
  }
  const images = photoUrls(snapshot, slug, baseUrl);
  if (images.length > 0) {
    doc.image = images;
  }
  return doc;
}

/** schema.org/ItemList from a list snapshot. */
function listJsonLd(snapshot: PublishedSnapshot): JsonLdDocument {
  return {
    '@context': 'https://schema.org',
    '@type': 'ItemList',
    name: snapshot.title,
    numberOfItems: snapshot.items.length,
    itemListElement: snapshot.items.map((item, idx) => ({
      '@type': 'ListItem',
      position: idx + 1,
      name: ingredientLine(item),
    })),
  };
}

/**
 * Render one snapshot item as a single human-readable line ("2 cup flour",
 * "Eggs"), the free-text form schema.org `recipeIngredient` expects and our own
 * importer parses back into {qty, unit, name}. The quantity is dropped when it is
 * the default 1 with no unit, so a bare item reads as just its name.
 */
function ingredientLine(item: SnapshotItem): string {
  const qty = item.qty;
  const parts: string[] = [];
  // Only prefix a quantity when it adds information (a non-1 count, or any unit).
  // JS already renders 2 as "2" and 1.5 as "1.5", so String() is the right form.
  if (item.unit) {
    parts.push(String(qty), item.unit);
  } else if (qty != null && qty !== 1) {
    parts.push(String(qty));
  }
  if (item.brand) parts.push(item.brand);
  parts.push(item.nm);
  return parts.join(' ').trim();
}

/** Whole minutes -> an ISO-8601 duration ("PT1H30M"), the form the importer reads. */
function isoDuration(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `PT${h > 0 ? `${h}H` : ''}${m > 0 || h === 0 ? `${m}M` : ''}`;
}
