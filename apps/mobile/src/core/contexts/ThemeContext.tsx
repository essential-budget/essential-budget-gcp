import { createContext, useContext, useEffect, useRef } from 'react';
import type { ThemeVariant, ThemeData } from '@my-eb-app/shared/schemas/budget-tracker';
import {
  themeVariantToCssProperties,
  generateIonicColorOverrides,
  getThemeCssPrefix,
} from '@my-eb-app/shared';

export interface CustomThemeState {
  themeId: string | null;
  themeData: ThemeData | null;
  isLoading: boolean;
}

export interface ThemeContextType {
  // Light/Dark mode
  isDark: boolean;
  toggleTheme: () => void;

  // Custom theme
  customTheme: CustomThemeState;
  applyCustomTheme: (themeId: string | null, themeData: ThemeData | null) => void;
  clearCustomTheme: () => void;
}

const DEFAULT_CUSTOM_THEME: CustomThemeState = {
  themeId: null,
  themeData: null,
  isLoading: false,
};

export const ThemeContext = createContext<ThemeContextType>({
  isDark: false,
  toggleTheme: () => {},
  customTheme: DEFAULT_CUSTOM_THEME,
  applyCustomTheme: () => {},
  clearCustomTheme: () => {},
});

export const useTheme = (): ThemeContextType => useContext(ThemeContext);

/**
 * Apply theme CSS properties to a DOM element
 */
function applyThemeToElement(element: HTMLElement, variant: ThemeVariant): void {
  const properties = themeVariantToCssProperties(variant);

  for (const [key, value] of Object.entries(properties)) {
    element.style.setProperty(key, value);
  }

  // Apply Ionic color overrides
  const ionicOverrides = generateIonicColorOverrides(variant.clr);
  for (const [key, value] of Object.entries(ionicOverrides)) {
    element.style.setProperty(key, value);
  }
}

/**
 * Remove theme CSS properties from a DOM element
 */
function removeThemeFromElement(element: HTMLElement): void {
  const prefix = getThemeCssPrefix();
  const propsToRemove: string[] = [];

  for (let i = 0; i < element.style.length; i++) {
    const prop = element.style[i];
    if (prop.startsWith(prefix) || prop.startsWith('--ion-color-')) {
      propsToRemove.push(prop);
    }
  }

  for (const prop of propsToRemove) {
    element.style.removeProperty(prop);
  }
}

/**
 * Hook to manage custom theme application to the DOM
 * Used internally by ThemeProvider
 */
export function useThemeApplication(
  isDark: boolean,
  customTheme: CustomThemeState,
): void {
  const appliedThemeRef = useRef<string | null>(null);

  useEffect(() => {
    const rootElement = document.documentElement;

    // If we have theme data, apply the appropriate variant
    if (customTheme.themeData) {
      const variant: ThemeVariant = isDark
        ? customTheme.themeData.dk
        : customTheme.themeData.lt;

      applyThemeToElement(rootElement, variant);
      appliedThemeRef.current = customTheme.themeId;
    } else if (appliedThemeRef.current !== null) {
      // Theme was removed, clear custom properties
      removeThemeFromElement(rootElement);
      appliedThemeRef.current = null;
    }
  }, [isDark, customTheme.themeId, customTheme.themeData]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      if (appliedThemeRef.current !== null) {
        removeThemeFromElement(document.documentElement);
      }
    };
  }, []);
}
