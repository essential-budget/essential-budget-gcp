/**
 * Google Fonts Loader
 *
 * Dynamically loads Google Fonts on demand with graceful offline fallback.
 * Uses the Google Fonts CSS API v2 for optimal loading.
 *
 * Supports loading ANY Google Font by name - the AI can pick any font it likes.
 */

import { isSafeFontName } from '@my-eb-app/shared';

// Track which fonts have been loaded to avoid duplicate requests
const loadedFonts = new Set<string>();

// Google Fonts API base URL
const GOOGLE_FONTS_API = 'https://fonts.googleapis.com/css2';

// System fonts that don't need loading
const SYSTEM_FONTS = new Set([
  'system-ui',
  'Georgia',
  'monospace',
  'serif',
  'sans-serif',
  'cursive',
  'fantasy',
]);

/**
 * Convert font name to Google Fonts URL parameter format
 * e.g., "Open Sans" -> "Open+Sans:wght@400;700"
 */
function fontNameToGoogleParam(fontName: string): string {
  const urlName = fontName.replace(/ /g, '+');
  // Request both normal and bold weights for flexibility
  return `${urlName}:wght@400;700`;
}

/**
 * Get the CSS font-family value for any font (with fallbacks)
 * Works with any Google Font name, not just ones in a predefined catalog
 */
export function getFontFamily(fontName: string): string {
  // System fonts - use their native fallback stacks
  if (fontName === 'system-ui') {
    return 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
  }
  if (fontName === 'Georgia') {
    return 'Georgia, "Times New Roman", serif';
  }
  if (fontName === 'monospace') {
    return 'ui-monospace, "SF Mono", SFMono-Regular, Menlo, Monaco, Consolas, monospace';
  }

  // Runtime backstop (M6): never interpolate a font name that could break out of
  // the CSS string context. Anything failing the charset falls back to the safe
  // default stack instead.
  if (!isSafeFontName(fontName)) {
    return 'system-ui, sans-serif';
  }

  // For Google Fonts - quote the name and add system fallback
  // If offline and font isn't cached, browser will use the fallback
  return `"${fontName}", system-ui, sans-serif`;
}

/**
 * Check if a font name is a system font (no loading needed)
 */
export function isSystemFont(fontName: string): boolean {
  return SYSTEM_FONTS.has(fontName);
}

/**
 * Load a Google Font by injecting a <link> element
 * Works with ANY Google Font name - not limited to a predefined list
 * Returns immediately - font loading happens asynchronously
 * If offline, the CSS request will fail silently and fallback fonts will be used
 */
export function loadGoogleFont(fontName: string): void {
  // Skip system fonts and already loaded fonts
  if (isSystemFont(fontName) || loadedFonts.has(fontName)) {
    return;
  }

  // Mark as loading to prevent duplicate requests
  loadedFonts.add(fontName);

  // Create link element for Google Fonts CSS
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = `${GOOGLE_FONTS_API}?family=${fontNameToGoogleParam(fontName)}&display=swap`;

  // Add to document head - if request fails (offline), fallback fonts will be used
  document.head.appendChild(link);
}

/**
 * Load multiple Google Fonts at once (more efficient than individual requests)
 */
export function loadGoogleFonts(fontNames: string[]): void {
  // Filter to only non-system fonts that haven't been loaded
  const fontsToLoad = fontNames.filter(
    (name) => !isSystemFont(name) && !loadedFonts.has(name),
  );

  if (fontsToLoad.length === 0) {
    return;
  }

  // Mark all as loading
  fontsToLoad.forEach((name) => loadedFonts.add(name));

  // Build combined Google Fonts URL for efficiency
  const families = fontsToLoad.map(fontNameToGoogleParam).join('&family=');

  // Create single link element for all fonts
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = `${GOOGLE_FONTS_API}?family=${families}&display=swap`;

  document.head.appendChild(link);
}

/**
 * Preconnect to Google Fonts for faster loading
 * Call this early in app initialization
 */
export function preconnectGoogleFonts(): void {
  // Check if already preconnected
  if (
    document.querySelector(
      'link[href*="fonts.googleapis.com"][rel="preconnect"]',
    )
  ) {
    return;
  }

  // Preconnect to Google Fonts API
  const preconnectApi = document.createElement('link');
  preconnectApi.rel = 'preconnect';
  preconnectApi.href = 'https://fonts.googleapis.com';
  document.head.appendChild(preconnectApi);

  // Preconnect to Google Fonts static (where font files are served)
  const preconnectStatic = document.createElement('link');
  preconnectStatic.rel = 'preconnect';
  preconnectStatic.href = 'https://fonts.gstatic.com';
  preconnectStatic.crossOrigin = 'anonymous';
  document.head.appendChild(preconnectStatic);
}

/**
 * Curated list of fonts for the manual UI font picker.
 * Organized by category for easier browsing.
 * AI-generated themes can use ANY Google Font - this is just for manual selection.
 */
export const FONT_PICKER_OPTIONS = {
  system: [
    { name: 'system-ui', displayName: 'System Default' },
    { name: 'Georgia', displayName: 'Georgia (Serif)' },
    { name: 'monospace', displayName: 'Monospace' },
  ],
  sansSerif: [
    { name: 'Roboto', displayName: 'Roboto' },
    { name: 'Open Sans', displayName: 'Open Sans' },
    { name: 'Lato', displayName: 'Lato' },
    { name: 'Poppins', displayName: 'Poppins' },
    { name: 'Montserrat', displayName: 'Montserrat' },
    { name: 'Raleway', displayName: 'Raleway' },
    { name: 'Oswald', displayName: 'Oswald' },
  ],
  serif: [
    { name: 'Playfair Display', displayName: 'Playfair Display' },
    { name: 'Merriweather', displayName: 'Merriweather' },
    { name: 'Lora', displayName: 'Lora' },
    { name: 'Libre Baskerville', displayName: 'Libre Baskerville' },
  ],
  handwriting: [
    { name: 'Dancing Script', displayName: 'Dancing Script' },
    { name: 'Pacifico', displayName: 'Pacifico' },
    { name: 'Caveat', displayName: 'Caveat' },
    { name: 'Great Vibes', displayName: 'Great Vibes' },
    { name: 'Sacramento', displayName: 'Sacramento' },
  ],
  display: [
    { name: 'Bebas Neue', displayName: 'Bebas Neue' },
    { name: 'Righteous', displayName: 'Righteous' },
    { name: 'Bangers', displayName: 'Bangers' },
  ],
  retro: [
    { name: 'Press Start 2P', displayName: 'Press Start 2P (Pixel)' },
    { name: 'Pixelify Sans', displayName: 'Pixelify Sans (Pixel)' },
    { name: 'VT323', displayName: 'VT323 (Retro Terminal)' },
    { name: 'Silkscreen', displayName: 'Silkscreen (Pixel)' },
    { name: 'DotGothic16', displayName: 'DotGothic16 (Pixel)' },
  ],
  medieval: [
    { name: 'Cinzel', displayName: 'Cinzel (Roman)' },
    { name: 'Uncial Antiqua', displayName: 'Uncial Antiqua (Celtic)' },
    { name: 'MedievalSharp', displayName: 'MedievalSharp' },
    { name: 'Almendra', displayName: 'Almendra' },
    { name: 'IM Fell English', displayName: 'IM Fell English' },
  ],
} as const;

export type FontCategory = keyof typeof FONT_PICKER_OPTIONS;

/**
 * Get display name for a font category
 */
export function getCategoryDisplayName(category: FontCategory): string {
  const names: Record<FontCategory, string> = {
    system: 'System',
    sansSerif: 'Sans-Serif',
    serif: 'Serif',
    handwriting: 'Handwriting',
    display: 'Display',
    retro: 'Retro/Gaming',
    medieval: 'Medieval/Fantasy',
  };
  return names[category];
}

/**
 * Get all font options as a flat array
 */
export function getAllFontOptions(): Array<{
  name: string;
  displayName: string;
  category: FontCategory;
}> {
  const options: Array<{
    name: string;
    displayName: string;
    category: FontCategory;
  }> = [];
  for (const [category, fonts] of Object.entries(FONT_PICKER_OPTIONS)) {
    for (const font of fonts) {
      options.push({ ...font, category: category as FontCategory });
    }
  }
  return options;
}
