/**
 * Public snapshot read (shopping-list + recipes plan, sections 8, 10; D8).
 *
 * GET /api/published/:slug returns a published list/recipe snapshot to ANYONE,
 * no auth. This is the public face of the publish viral loop: a shared link that
 * a non-user can open and (once signed in, via the import route in slice 6.1b)
 * clone into their own budget.
 *
 * It is UNAUTHENTICATED by design and therefore mounted before the wildcard auth
 * middleware (like /api/geolocation). Safe because the response is deliberately
 * minimal: only the slug, kind, title, and the frozen, price-free snapshot. It
 * exposes NO owner id, budget id, source ids, or any per-viewer price (D8) - the
 * snapshot is built to carry items only. No mutation, no rate-sensitive cost.
 */

import { Hono } from 'hono';
import { createPublishedItemSetRepository } from '../repositories';
import { snapshotToJsonLd } from '../services/shopping/published-jsonld.service';
import { publishedImagePaths } from '../services/shopping/recipe-image.service';
import { downloadObject } from '../services/object-storage.service';

const publishedApp = new Hono();

/** Storage collaborator, injected rather than `mock.module`'d (see recipes.ts). */
export const publishedPhotoDeps = { downloadObject };

// GET /api/published/:slug - public read of a frozen snapshot (no auth).
publishedApp.get('/:slug', async (c) => {
  const slug = c.req.param('slug');
  try {
    // No user context: an unauthenticated repository instance is fine - the only
    // query (getPublicBySlug) is intentionally public and reads nothing
    // user-scoped.
    const repo = createPublishedItemSetRepository();
    const view = await repo.getPublicBySlug(slug);
    if (!view) return c.json({ error: 'Not found' }, 404);
    return c.json(view);
  } catch (error) {
    console.error('Error reading published snapshot:', error);
    return c.json({ error: 'Failed to read published content' }, 500);
  }
});

// GET /api/published/:slug/jsonld - the SAME public snapshot serialized as
// schema.org JSON-LD (a Recipe for a recipe, an ItemList for a list), the
// portable interchange format (plan sections 8, 8.5; D10). No auth, price-free
// by construction (it reads only the public snapshot). Declared after /:slug so
// the static "jsonld" segment is unambiguous (Hono matches the longer pattern).
publishedApp.get('/:slug/jsonld', async (c) => {
  const slug = c.req.param('slug');
  try {
    const repo = createPublishedItemSetRepository();
    const view = await repo.getPublicBySlug(slug);
    if (!view) return c.json({ error: 'Not found' }, 404);
    // The conventional content type for a JSON-LD document.
    c.header('Content-Type', 'application/ld+json');
    // The absolute base for photo URLs comes from THIS request rather than an
    // env var, so it is right in local dev, e2e and production without another
    // setting to keep in sync. A consumer scraping the document has no other
    // base to resolve a relative URL against, and schema.org consumers
    // (Google's rich results among them) want absolute image URLs.
    return c.body(
      JSON.stringify(snapshotToJsonLd(view, new URL(c.req.url).origin)),
    );
  } catch (error) {
    console.error('Error emitting published JSON-LD:', error);
    return c.json({ error: 'Failed to read published content' }, 500);
  }
});

/**
 * GET /api/published/:slug/images/:imageId/:variant - the bytes of a published
 * photo, to ANYONE (recipe photos plan, decision 4/8). These bytes are
 * deliberately public: they are on a page the publisher chose to publish.
 *
 * PATH DERIVATION IS THE SECURITY PROPERTY. The object path is built from the
 * published row's OWN id plus an image id that must appear in that snapshot's
 * own image list. Nothing is read from a stored path and nothing is taken from
 * the request beyond ids that are checked first, so a crafted id cannot reach
 * another publish's object, and it can never reach a budget-scoped one at all:
 * those live under a different prefix this route cannot name.
 *
 * `public` cache headers, unlike the budget-scoped serve route's `private`. The
 * content is world-readable by design, so a shared cache holding it is correct
 * rather than a leak, and unpublishing removes the objects.
 */
publishedApp.get('/:slug/images/:imageId/:variant', async (c) => {
  const slug = c.req.param('slug');
  const imageId = c.req.param('imageId');
  const variant = c.req.param('variant');
  if (variant !== 'image' && variant !== 'thumb') {
    return c.json({ error: 'Unknown variant' }, 400);
  }
  try {
    const repo = createPublishedItemSetRepository();
    const row = await repo.getBySlugWithId(slug);
    if (!row) return c.json({ error: 'Not found' }, 404);
    // Membership of THIS snapshot's image list is what authorizes the read.
    if (!(row.snapshot.images ?? []).some((i) => i.id === imageId)) {
      return c.json({ error: 'Not found' }, 404);
    }
    const paths = publishedImagePaths(row.id, imageId);
    const buffer = await publishedPhotoDeps.downloadObject(
      variant === 'image' ? paths.imagePath : paths.thumbnailPath,
    );
    return c.body(new Uint8Array(buffer), 200, {
      'Content-Type': 'image/jpeg',
      'Cache-Control': 'public, max-age=86400, immutable',
    });
  } catch {
    // A missing object reads as a missing photo, not a server fault: the copy
    // may not have landed, and the caller's next move is the same either way.
    return c.json({ error: 'Not found' }, 404);
  }
});

export default publishedApp;
