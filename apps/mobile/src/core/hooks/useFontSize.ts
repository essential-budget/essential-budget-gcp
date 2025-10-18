import { useEffect, useState } from 'react';
import { Preferences } from '@capacitor/preferences';

const DEFAULT_FONT_SIZE = 1.0;
const MIN_FONT_SIZE = 0.85;
const MAX_FONT_SIZE = 2.0;
const FONT_SIZE_PREFERENCE_KEY = 'budgetAppFontSize';

interface UseFontSizeResult {
  fontSize: number;
  setFontSize: (size: number) => Promise<void>;
  isLoading: boolean;
}

/**
 * Hook for managing global font size accessibility setting.
 * Applies font size scale to the document root element and persists to localStorage.
 *
 * This is a device-only setting (not synced across devices).
 *
 * Font size scale range: 0.85 (smallest) to 2.0 (largest)
 * Default: 1.0 (base size from main.scss)
 *
 * @returns Font size value, setter, and loading state
 */
export function useFontSize(): UseFontSizeResult {
  const [isLoading, setIsLoading] = useState(false);
  const [fontSize, setFontSizeState] = useState<number>(DEFAULT_FONT_SIZE);

  // Load font size from localStorage on mount
  useEffect(() => {
    const loadFontSize = async () => {
      try {
        const { value } = await Preferences.get({ key: FONT_SIZE_PREFERENCE_KEY });
        const loadedFontSize = value ? JSON.parse(value) : DEFAULT_FONT_SIZE;
        setFontSizeState(loadedFontSize);
        applyFontSizeToDocument(loadedFontSize);
      } catch (error) {
        console.error('Error reading font size preference:', error);
        setFontSizeState(DEFAULT_FONT_SIZE);
        applyFontSizeToDocument(DEFAULT_FONT_SIZE);
      }
    };

    loadFontSize();
  }, []);

  const setFontSize = async (size: number): Promise<void> => {
    // Clamp value to valid range
    const clampedSize = Math.max(MIN_FONT_SIZE, Math.min(MAX_FONT_SIZE, size));

    setIsLoading(true);
    try {
      // Update state and apply to document immediately for responsive UI
      setFontSizeState(clampedSize);
      applyFontSizeToDocument(clampedSize);

      // Persist to localStorage
      await Preferences.set({
        key: FONT_SIZE_PREFERENCE_KEY,
        value: JSON.stringify(clampedSize),
      });
    } catch (error) {
      console.error('Error saving font size preference:', error);
      throw error;
    } finally {
      setIsLoading(false);
    }
  };

  return {
    fontSize,
    setFontSize,
    isLoading,
  };
}

/**
 * Applies font size scale to the document root element.
 * This scales all rem-based units throughout the app.
 *
 * @param scale - Font size scale (0.85-2.0)
 */
function applyFontSizeToDocument(scale: number): void {
  const baseFontSize = 16; // Base font size in pixels
  const scaledSize = baseFontSize * scale;
  document.documentElement.style.setProperty('--user-font-scale', `${scaledSize}px`);
}
