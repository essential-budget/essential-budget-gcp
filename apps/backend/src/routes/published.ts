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

const publishedApp = new Hono();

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
    return c.body(JSON.stringify(snapshotToJsonLd(view)));
  } catch (error) {
    console.error('Error emitting published JSON-LD:', error);
    return c.json({ error: 'Failed to read published content' }, 500);
  }
});

export default publishedApp;
