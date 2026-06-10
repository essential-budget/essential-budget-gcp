/**
 * FontApiService - Handles Google Fonts validation API calls
 *
 * Responsibilities:
 * - Validate font names against Google Fonts cache
 * - Search for fonts by name
 * - Check cache status
 */

import { ApiClient } from '../ApiClient';

interface FontValidationResponse {
  valid: Record<string, boolean>;
  cached: boolean;
  message?: string;
}

interface FontSearchResponse {
  fonts: string[];
}

interface FontStatusResponse {
  count: number;
  lastSync: string | null;
}

export class FontApiService {
  private static instance: FontApiService | null = null;
  private api: ApiClient;

  private constructor() {
    this.api = ApiClient.getInstance();
  }

  static getInstance(): FontApiService {
    if (!FontApiService.instance) {
      FontApiService.instance = new FontApiService();
    }
    return FontApiService.instance;
  }

  /**
   * Validate one or more font names against the Google Fonts cache
   * @param fontNames - Array of font names to validate
   * @returns Object with font name as key and validity as value
   */
  async validateFonts(fontNames: string[]): Promise<FontValidationResponse> {
    const fonts = fontNames.join(',');
    return this.api.request<FontValidationResponse>(
      'GET',
      `/api/fonts/validate?fonts=${encodeURIComponent(fonts)}`,
    );
  }

  /**
   * Validate a single font name
   * @param fontName - Font name to validate
   * @returns true if valid, false if invalid, null if cache not populated
   */
  async isValidFont(fontName: string): Promise<boolean | null> {
    const response = await this.validateFonts([fontName]);
    if (!response.cached) {
      return null; // Can't validate - cache not populated
    }
    return response.valid[fontName] ?? false;
  }

  /**
   * Search for fonts by partial name match
   * @param query - Search query (min 2 chars)
   * @param limit - Max results (default 20)
   * @returns Array of matching font names
   */
  async searchFonts(query: string, limit = 20): Promise<string[]> {
    const response = await this.api.request<FontSearchResponse>(
      'GET',
      `/api/fonts/search?q=${encodeURIComponent(query)}&limit=${limit}`,
    );
    return response.fonts;
  }

  /**
   * Get the status of the Google Fonts cache
   * @returns Cache count and last sync timestamp
   */
  async getStatus(): Promise<FontStatusResponse> {
    return this.api.request<FontStatusResponse>('GET', '/api/fonts/status');
  }
}

// Export singleton instance
export const fontApiService = FontApiService.getInstance();
