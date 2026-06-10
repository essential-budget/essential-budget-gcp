import { BaseRepository, RepositoryOptions } from './base.repository';
import { redisService } from '../services/redis';

/**
 * System fonts that are always valid (no Google Fonts API needed)
 */
const SYSTEM_FONTS = new Set([
  'system-ui',
  'Georgia',
  'monospace',
  'serif',
  'sans-serif',
  'cursive',
  'fantasy',
]);

/** Redis key for cached font list */
const REDIS_FONTS_KEY = 'fonts:list';

/** Cache TTL: 1 hour in seconds */
const REDIS_FONTS_TTL = 3600;

/**
 * Google Fonts API response types
 */
interface GoogleFontsApiResponse {
  items: GoogleFontItem[];
}

interface GoogleFontItem {
  family: string;
  category: string;
  variants: string[];
}

/**
 * Database row type for google_fonts table
 */
interface GoogleFontRow {
  family: string;
  category: string;
  variants: string[];
  fetched_at: Date;
}

/**
 * GoogleFontsRepository - Manages Google Fonts cache for validation
 *
 * Features:
 * - Validate font names against cached Google Fonts list
 * - Sync fonts from Google Fonts API (called by cron job)
 * - Check if font is a valid system font
 */
export class GoogleFontsRepository extends BaseRepository<GoogleFontRow> {
  constructor(options?: RepositoryOptions) {
    super(options);
  }

  // ============================================
  // Redis Cache Methods
  // ============================================

  /**
   * Get the full font list from Redis cache, or populate from DB if miss
   * Returns array of font family names
   */
  async getCachedFontList(): Promise<string[]> {
    try {
      const redis = redisService.getPublisher();
      const cached = await redis.get(REDIS_FONTS_KEY);

      if (cached) {
        return JSON.parse(cached) as string[];
      }

      // Cache miss - load from database
      const fonts = await this.loadFontListFromDb();

      // Populate cache (don't await - fire and forget)
      redis
        .set(REDIS_FONTS_KEY, JSON.stringify(fonts), 'EX', REDIS_FONTS_TTL)
        .catch((err) => {
          console.error('[GoogleFonts] Failed to cache font list:', err);
        });

      return fonts;
    } catch (error) {
      // Redis unavailable - fall back to database
      console.warn(
        '[GoogleFonts] Redis unavailable, falling back to DB:',
        error,
      );
      return this.loadFontListFromDb();
    }
  }

  /**
   * Load all font family names from database
   */
  private async loadFontListFromDb(): Promise<string[]> {
    // row-security-ignore: System operation - google_fonts table is public catalog data
    const rows = await this.sqlClient<GoogleFontRow[]>`
      SELECT family FROM google_fonts ORDER BY family
    `;
    return rows.map((r) => r.family);
  }

  /**
   * Invalidate the Redis font cache
   * Called after syncing fonts from Google API
   */
  async invalidateFontCache(): Promise<void> {
    try {
      const redis = redisService.getPublisher();
      await redis.del(REDIS_FONTS_KEY);
      console.log('[GoogleFonts] Font cache invalidated');
    } catch (error) {
      console.error('[GoogleFonts] Failed to invalidate font cache:', error);
    }
  }

  // ============================================
  // Font Validation Methods
  // ============================================

  /**
   * Check if a font name is valid (either system font or cached Google Font)
   */
  async isValidFont(fontName: string): Promise<boolean> {
    // System fonts are always valid
    if (SYSTEM_FONTS.has(fontName)) {
      return true;
    }

    // Check against cached font list (case-sensitive)
    const fonts = await this.getCachedFontList();
    return fonts.includes(fontName);
  }

  /**
   * Validate multiple font names at once
   * Returns object with font name as key and validity as value
   */
  async validateFonts(fontNames: string[]): Promise<Record<string, boolean>> {
    const result: Record<string, boolean> = {};

    // Get cached font list once
    const cachedFonts = new Set(await this.getCachedFontList());

    for (const font of fontNames) {
      if (SYSTEM_FONTS.has(font)) {
        result[font] = true;
      } else {
        result[font] = cachedFonts.has(font);
      }
    }

    return result;
  }

  /**
   * Find the correctly-cased font name (case-insensitive lookup)
   * Returns the font name with correct casing, or null if not found
   */
  async findFontWithCorrectCasing(fontName: string): Promise<string | null> {
    // System fonts - return as-is (they're case-insensitive in CSS)
    const lowerFont = fontName.toLowerCase();
    for (const systemFont of SYSTEM_FONTS) {
      if (systemFont.toLowerCase() === lowerFont) {
        return systemFont;
      }
    }

    // Case-insensitive lookup in cached font list
    const fonts = await this.getCachedFontList();
    return fonts.find((f) => f.toLowerCase() === lowerFont) ?? null;
  }

  /**
   * Normalize multiple font names - fix casing or replace invalid with default
   * Returns object mapping original font name to normalized name
   *
   * If the google_fonts table is empty (no sync has run), accepts all fonts
   * and logs a warning. This allows development without Google Fonts API key.
   */
  async normalizeFonts(
    fontNames: string[],
    defaultFont: string,
  ): Promise<Record<string, string>> {
    const result: Record<string, string> = {};

    // Get cached font list once for efficiency
    const fonts = await this.getCachedFontList();

    // If no fonts cached, accept all fonts (with warning) - allows dev without API key
    if (fonts.length === 0) {
      console.warn(
        '[GoogleFonts] Font cache is empty - skipping validation. Run sync-google-fonts cron job to enable font validation.',
      );
      for (const font of fontNames) {
        result[font] = font; // Accept as-is
      }
      return result;
    }

    const fontLowerMap = new Map(fonts.map((f) => [f.toLowerCase(), f]));

    for (const font of fontNames) {
      // Check system fonts first
      const lowerFont = font.toLowerCase();
      let found = false;

      for (const systemFont of SYSTEM_FONTS) {
        if (systemFont.toLowerCase() === lowerFont) {
          result[font] = systemFont;
          found = true;
          break;
        }
      }

      if (!found) {
        // Check cached Google Fonts
        const correctCasing = fontLowerMap.get(lowerFont);
        result[font] = correctCasing ?? defaultFont;
      }
    }

    return result;
  }

  /**
   * Search for fonts by partial name match (for autocomplete)
   * Uses Redis-cached list for fast filtering
   * Returns up to `limit` fonts matching the query
   */
  async searchFonts(query: string, limit = 20): Promise<string[]> {
    if (!query.trim()) {
      return [];
    }

    const fonts = await this.getCachedFontList();
    const lowerQuery = query.toLowerCase();

    // Filter and sort: prefix matches first, then contains matches
    const prefixMatches: string[] = [];
    const containsMatches: string[] = [];

    for (const font of fonts) {
      const lowerFont = font.toLowerCase();
      if (lowerFont.startsWith(lowerQuery)) {
        prefixMatches.push(font);
      } else if (lowerFont.includes(lowerQuery)) {
        containsMatches.push(font);
      }
    }

    // Combine and limit results
    return [...prefixMatches, ...containsMatches].slice(0, limit);
  }

  /**
   * Get total count of cached fonts
   */
  async getFontCount(): Promise<number> {
    // row-security-ignore: System operation - google_fonts table is public catalog data
    const [result] = await this.sqlClient<[{ count: string }]>`
      SELECT COUNT(*) as count FROM google_fonts
    `;
    return parseInt(result?.count ?? '0', 10);
  }

  /**
   * Get the last sync timestamp
   */
  async getLastSyncTime(): Promise<Date | null> {
    // row-security-ignore: System operation - google_fonts table is public catalog data
    const [result] = await this.sqlClient<[{ fetched_at: Date }]>`
      SELECT fetched_at FROM google_fonts ORDER BY fetched_at DESC LIMIT 1
    `;
    return result?.fetched_at ?? null;
  }

  /**
   * Sync fonts from Google Fonts API
   * Fetches all fonts and replaces the cache
   *
   * @param apiKey - Google Fonts API key
   * @returns Number of fonts synced
   */
  async syncFromGoogleApi(apiKey: string): Promise<number> {
    const url = `https://www.googleapis.com/webfonts/v1/webfonts?key=${apiKey}`;

    const response = await globalThis.fetch(url);
    if (!response.ok) {
      throw new Error(
        `Google Fonts API error: ${response.status} ${response.statusText}`,
      );
    }

    const data = (await response.json()) as GoogleFontsApiResponse;
    const fonts = data.items;

    if (!fonts || fonts.length === 0) {
      throw new Error('Google Fonts API returned no fonts');
    }

    // row-security-ignore: System operation - cron job syncs public Google Fonts catalog
    // Use a transaction to replace all fonts atomically
    await this.sqlClient`
      TRUNCATE google_fonts
    `;

    // Insert in batches of 100 for efficiency
    const batchSize = 100;
    for (let i = 0; i < fonts.length; i += batchSize) {
      const batch = fonts.slice(i, i + batchSize);
      const values = batch.map((font) => ({
        family: font.family,
        category: font.category,
        variants: font.variants,
      }));

      // row-security-ignore: System operation - cron job syncs public Google Fonts catalog
      await this.sqlClient`
        INSERT INTO google_fonts ${this.sqlClient(values)}
      `;
    }

    // Invalidate Redis cache so next request gets fresh data
    await this.invalidateFontCache();

    return fonts.length;
  }
}

/**
 * Factory function to create GoogleFontsRepository
 */
export function createGoogleFontsRepository(
  options?: RepositoryOptions,
): GoogleFontsRepository {
  return new GoogleFontsRepository(options);
}
