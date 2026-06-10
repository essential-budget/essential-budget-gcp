import { useEffect, useState } from 'react';
import { Preferences } from '@capacitor/preferences';

const DEFAULT_FONT_SIZE = 1.0;
const MIN_FONT_SIZE = 0.75;
const MAX_FONT_SIZE = 2.0;
const FONT_SIZE_PREFERENCE_KEY = 'budgetAppFontSize';

// Custom event for font size changes (works within same page)
const FONT_SIZE_CHANGE_EVENT = 'fontSizeChange';
const fontSizeEmitter = new EventTarget();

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
 * Font size scale range: 0.75 (smallest) to 2.0 (largest)
 * Default: 1.0 (base size from main.scss)
 *
 * @returns Font size value, setter, and loading state
 */
export function useFontSize(): UseFontSizeResult {
  const [isLoading, setIsLoading] = useState(false);
  const [fontSize, setFontSizeState] = useState<number>(DEFAULT_FONT_SIZE);

  // Set CSS variable immediately on mount with default value
  useEffect(() => {
    applyFontSizeToDocument(DEFAULT_FONT_SIZE);
  }, []);

  // Load font size from localStorage on mount
  useEffect(() => {
    const loadFontSize = async () => {
      try {
        const { value } = await Preferences.get({
          key: FONT_SIZE_PREFERENCE_KEY,
        });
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

    // Listen for font size changes from other components
    const handleFontSizeChange = (e: Event) => {
      const customEvent = e as CustomEvent<number>;
      setFontSizeState(customEvent.detail);
    };

    fontSizeEmitter.addEventListener(
      FONT_SIZE_CHANGE_EVENT,
      handleFontSizeChange,
    );
    return () =>
      fontSizeEmitter.removeEventListener(
        FONT_SIZE_CHANGE_EVENT,
        handleFontSizeChange,
      );
  }, []);

  const setFontSize = async (size: number): Promise<void> => {
    // Clamp value to valid range
    const clampedSize = Math.max(MIN_FONT_SIZE, Math.min(MAX_FONT_SIZE, size));

    setIsLoading(true);
    try {
      // Update state and apply to document immediately for responsive UI
      setFontSizeState(clampedSize);
      applyFontSizeToDocument(clampedSize);

      // Notify all other components using useFontSize()
      fontSizeEmitter.dispatchEvent(
        new CustomEvent(FONT_SIZE_CHANGE_EVENT, { detail: clampedSize }),
      );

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
 * @param scale - Font size scale (0.75-2.0)
 */
function applyFontSizeToDocument(scale: number): void {
  const baseFontSize = 16; // Base font size in pixels
  const scaledSize = baseFontSize * scale;
  document.documentElement.style.setProperty(
    '--user-font-scale',
    `${scaledSize}px`,
  );
  document.documentElement.style.setProperty(
    '--user-font-scale-factor',
    `${scale}`,
  );
}
