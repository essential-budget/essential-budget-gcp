import { Translations } from './types';
import enUS from './en-US.json'; // Import default locale statically

// Start with English loaded
const translations: Record<string, Translations> = {
  'en-US': enUS,
};

// Static loader map (F-L3): the previous fully-dynamic
// import(`./${locale}.json`) emitted NOTHING in production builds (Vite
// cannot analyze it), so non-default locales silently fell back to en-US
// on every boot after a failed fetch. Vite splits each entry here into a
// real lazy chunk. Add new locales to this map.
const localeLoaders: Record<string, () => Promise<{ default: Translations }>> =
  {
    'es-MX': () => import('./es-MX.json'),
  };

// Cache for loading states
const loadingStates: Record<string, Promise<void> | undefined> = {};

/**
 * Dynamically loads translations for a locale
 * Falls back to en-US if specified locale fails to load
 */
export async function loadLocaleTranslations(locale: string): Promise<void> {
  // Don't load if we already have it
  if (translations[locale]) {
    return;
  }

  // If it's en-US, we already have it loaded
  if (locale === 'en-US') {
    return;
  }

  // Don't start loading if we're already loading
  if (loadingStates[locale]) {
    return loadingStates[locale];
  }

  try {
    // Start loading
    loadingStates[locale] = (async () => {
      const loader = localeLoaders[locale];
      if (!loader) {
        throw new Error(`No translation loader registered for ${locale}`);
      }
      const module = await loader();
      translations[locale] = module.default;
    })();

    await loadingStates[locale];
  } catch (error) {
    console.warn(
      `Failed to load translations for locale: ${locale}, falling back to en-US`,
      error,
    );
    // Clear the loading state
    delete loadingStates[locale];
    // Explicitly set this locale to use en-US translations
    translations[locale] = translations['en-US'];
  }
}

/**
 * Gets translation string with variables replaced
 * Always falls back to en-US if the specified locale is unavailable
 */
export function translate(
  key: string,
  locale: string = 'en-US',
  variables: Record<string, string | number> = {},
): string {
  // Get the translations for the locale, always fallback to en-US
  const localeTranslations = translations[locale] || translations['en-US'];

  // Get the translation string using the key path
  const keys = key.split('.');
  let value = keys.reduce(
    (obj: any, key) => obj?.[key],
    localeTranslations,
  ) as string;

  // If key not found in specified locale, try en-US
  if (!value && locale !== 'en-US') {
    value = keys.reduce(
      (obj: any, key) => obj?.[key],
      translations['en-US'],
    ) as string;
  }

  // If still not found, return the key
  if (!value) {
    console.warn(
      `Translation missing for key: ${key} in locale: ${locale} and en-US`,
    );
    return key;
  }

  // Replace variables in string
  Object.entries(variables).forEach(([key, val]) => {
    value = value.replace(new RegExp(`{${key}}`, 'g'), val.toString());
  });

  return value;
}
