/**
 * Font Routes - Google Fonts validation endpoints
 *
 * Provides font validation against the cached Google Fonts list.
 * These routes are public (no auth required) since font validation
 * is needed during theme editing before save.
 */

import { Hono } from 'hono';
import { createGoogleFontsRepository } from '../repositories';
import { getRepositoryOptions } from '../utils/repository-helpers';

const app = new Hono();

/**
 * GET /api/fonts/validate
 *
 * Validate one or more font names against the Google Fonts cache.
 * Query params:
 *   - fonts: comma-separated list of font names (required)
 *
 * Returns: { valid: { [fontName]: boolean }, cached: boolean }
 *
 * If the cache is empty, returns cached: false and valid: {} (fonts can't be validated)
 */
app.get('/validate', async (c) => {
  const fontsParam = c.req.query('fonts');

  if (!fontsParam) {
    return c.json({ error: 'Missing fonts parameter' }, 400);
  }

  const fontNames = fontsParam
    .split(',')
    .map((f) => f.trim())
    .filter(Boolean);

  if (fontNames.length === 0) {
    return c.json({ error: 'No valid font names provided' }, 400);
  }

  if (fontNames.length > 10) {
    return c.json({ error: 'Maximum 10 fonts per request' }, 400);
  }

  try {
    const options = getRepositoryOptions(c);
    const googleFontsRepo = createGoogleFontsRepository(options);

    // Check if cache has data
    const fontCount = await googleFontsRepo.getFontCount();
    if (fontCount === 0) {
      // Cache is empty - can't validate fonts
      return c.json({
        valid: {},
        cached: false,
        message: 'Font cache not yet populated',
      });
    }

    const validationResult = await googleFontsRepo.validateFonts(fontNames);

    return c.json({
      valid: validationResult,
      cached: true,
    });
  } catch (error) {
    console.error('Error validating fonts:', error);
    return c.json({ error: 'Failed to validate fonts' }, 500);
  }
});

/**
 * GET /api/fonts/search
 *
 * Search for fonts by partial name match (for autocomplete).
 * Query params:
 *   - q: search query (required, min 2 chars)
 *   - limit: max results (optional, default 20, max 50)
 *
 * Returns: { fonts: string[] }
 */
app.get('/search', async (c) => {
  const query = c.req.query('q');
  const limitParam = c.req.query('limit');

  if (!query || query.length < 2) {
    return c.json({ error: 'Query must be at least 2 characters' }, 400);
  }

  const limit = Math.min(Math.max(1, parseInt(limitParam || '20', 10)), 50);

  try {
    const options = getRepositoryOptions(c);
    const googleFontsRepo = createGoogleFontsRepository(options);

    const fonts = await googleFontsRepo.searchFonts(query, limit);

    return c.json({ fonts });
  } catch (error) {
    console.error('Error searching fonts:', error);
    return c.json({ error: 'Failed to search fonts' }, 500);
  }
});

/**
 * GET /api/fonts/status
 *
 * Get the status of the Google Fonts cache.
 *
 * Returns: { count: number, lastSync: string | null }
 */
app.get('/status', async (c) => {
  try {
    const options = getRepositoryOptions(c);
    const googleFontsRepo = createGoogleFontsRepository(options);

    const [count, lastSync] = await Promise.all([
      googleFontsRepo.getFontCount(),
      googleFontsRepo.getLastSyncTime(),
    ]);

    return c.json({
      count,
      lastSync: lastSync?.toISOString() ?? null,
    });
  } catch (error) {
    console.error('Error getting font cache status:', error);
    return c.json({ error: 'Failed to get status' }, 500);
  }
});

export default app;
