import { createContext, useContext, useEffect, useRef } from 'react';
import type {
  ThemeVariant,
  ThemeData,
} from '@my-eb-app/shared/schemas/budget-tracker';
import {
  themeVariantToCssProperties,
  generateIonicColorOverrides,
  generateIonicFontOverrides,
  getThemeCssPrefix,
  getAccessibleTextColor,
  DEFAULT_PALETTE,
  DEFAULT_INCOME_COLOR,
  DEFAULT_DISABLED_COLOR,
  type ThemePalette,
} from '@my-eb-app/shared';
import { loadGoogleFonts } from '@/features/theming/utils/google-fonts-loader';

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
  applyCustomTheme: (
    themeId: string | null,
    themeData: ThemeData | null,
  ) => void;
  clearCustomTheme: () => void;

  // Palette for dynamic category/account colors
  palette: ThemePalette;
  // Background color for contrast calculations
  backgroundColor: string;
}

const DEFAULT_CUSTOM_THEME: CustomThemeState = {
  themeId: null,
  themeData: null,
  isLoading: false,
};

const DEFAULT_THEME_PALETTE: ThemePalette = {
  pal: DEFAULT_PALETTE,
  inc: DEFAULT_INCOME_COLOR,
  dis: DEFAULT_DISABLED_COLOR,
};

export const ThemeContext = createContext<ThemeContextType>({
  isDark: false,
  toggleTheme: () => {},
  customTheme: DEFAULT_CUSTOM_THEME,
  applyCustomTheme: () => {},
  clearCustomTheme: () => {},
  palette: DEFAULT_THEME_PALETTE,
  backgroundColor: '#ffffff',
});

export const useTheme = (): ThemeContextType => useContext(ThemeContext);

// ID for the injected theme style element
const THEME_STYLE_ID = 'eb-custom-theme-styles';

/**
 * Select the theme variant that can actually be applied for the current mode.
 *
 * Returns null when there is no theme data or the variant is incomplete
 * (missing colors, typography, or grid). Both useThemeApplication and the
 * App-level palette-class logic must use this same predicate: an applied
 * custom theme and Ionic's `ion-palette-dark` class are mutually exclusive,
 * because dark.class.css redefines every `--ion-*` variable under that class
 * and would override the theme's :root values for the whole subtree.
 */
export function selectApplicableVariant(
  themeData: ThemeData | null,
  isDark: boolean,
): ThemeVariant | null {
  if (!themeData) return null;
  const variant = isDark ? themeData.dark : themeData.light;
  const isComplete = variant?.colors && variant?.typography && variant?.grid;
  return isComplete ? (variant as ThemeVariant) : null;
}

/**
 * Classes for IonApp that drive dark mode. `ion-palette-dark` is only allowed
 * when NO custom theme is applied: on IonApp it would re-scope Ionic's default
 * dark palette over the custom theme for every descendant (the exact bug that
 * left pages half-themed in dark mode).
 */
export function appDarkModeClasses(
  isDark: boolean,
  customThemeApplied: boolean,
): string[] {
  if (!isDark) return [];
  return customThemeApplied ? ['dark'] : ['dark', 'ion-palette-dark'];
}

/**
 * Temporarily strip an applied custom theme from the DOM (login page: a
 * consistent branded experience, but the user's light/dark preference is
 * kept). Returns a restore function for unmount.
 *
 * `isDark` must be the app's actual dark-mode state: while the custom theme
 * is suspended, Ionic's dark palette class carries dark mode, and when the
 * theme is restored the class must go again (they are mutually exclusive,
 * see selectApplicableVariant).
 */
export function suspendCustomTheme(isDark: boolean): () => void {
  const root = document.documentElement;

  const hadCustomThemeClass = root.classList.contains('eb-custom-theme');
  const themeStyleElement = document.getElementById(THEME_STYLE_ID);
  const savedThemeStyles = themeStyleElement?.textContent || null;

  // Save inline theme styles (custom theme properties only)
  const savedInlineStyles: { prop: string; value: string }[] = [];
  const themePrefixes = [
    '--eb-theme-',
    '--ion-color-',
    '--ion-background',
    '--ion-text',
    '--ion-item',
    '--ion-toolbar',
    '--ion-card',
    '--ion-tab',
    '--ion-border',
    '--ion-font',
  ];
  for (let i = 0; i < root.style.length; i++) {
    const prop = root.style[i];
    if (themePrefixes.some((prefix) => prop.startsWith(prefix))) {
      savedInlineStyles.push({
        prop,
        value: root.style.getPropertyValue(prop),
      });
    }
  }

  // Clear custom theme only - preserve dark mode
  root.classList.remove('eb-custom-theme');
  themeStyleElement?.remove();
  savedInlineStyles.forEach(({ prop }) => root.style.removeProperty(prop));

  // The custom theme kept ion-palette-dark off; with the theme suspended,
  // dark mode needs the class back (D-036: this used to check a `dark`
  // class that never exists on <html>, so dark mode showed light defaults).
  if (hadCustomThemeClass && isDark) {
    root.classList.add('ion-palette-dark');
  }

  return () => {
    if (hadCustomThemeClass) root.classList.add('eb-custom-theme');
    if (savedThemeStyles) {
      let styleEl = document.getElementById(THEME_STYLE_ID);
      if (!styleEl) {
        styleEl = document.createElement('style');
        styleEl.id = THEME_STYLE_ID;
        document.head.appendChild(styleEl);
      }
      styleEl.textContent = savedThemeStyles;
    }
    savedInlineStyles.forEach(({ prop, value }) =>
      root.style.setProperty(prop, value),
    );
    // Custom themes and ion-palette-dark are mutually exclusive
    if (hadCustomThemeClass) {
      root.classList.remove('ion-palette-dark');
    }
  };
}

/**
 * Apply theme CSS properties to a DOM element
 * Uses injected <style> element and removes Ionic's dark palette class to prevent conflicts
 */
function applyThemeToElement(
  element: HTMLElement,
  variant: ThemeVariant,
): void {
  const properties = themeVariantToCssProperties(variant);
  const ionicColorOverrides = generateIonicColorOverrides(variant.colors);
  const ionicFontOverrides = generateIonicFontOverrides(variant.typography);

  // Load any Google Fonts used by this theme (async, graceful fallback if offline)
  const { heading, body } = variant.typography;
  const uniqueFonts = [...new Set([heading, body])];
  loadGoogleFonts(uniqueFonts);

  // Combine all properties
  const allProperties = {
    ...properties,
    ...ionicColorOverrides,
    ...ionicFontOverrides,
  };

  // Remove Ionic's dark palette class to prevent its hardcoded colors from applying
  // We'll provide all the colors ourselves via CSS variables
  element.classList.remove('ion-palette-dark');
  element.classList.add('eb-custom-theme');

  // Build CSS rules with !important to override :root defaults in main.scss
  const cssLinesImportant = Object.entries(allProperties)
    .map(([key, value]) => `  ${key}: ${value} !important;`)
    .join('\n');

  const bgColor = ionicColorOverrides['--ion-background-color'];
  const srfColor = ionicColorOverrides['--ion-item-background'];
  const cardColor = ionicColorOverrides['--ion-card-background'];
  const textColor = ionicColorOverrides['--ion-text-color'];
  const primaryColor = ionicColorOverrides['--ion-color-primary'];
  const borderColor = ionicColorOverrides['--ion-border-color'];

  // Calculate accessible text color for legal text (consent, warnings, payment dialogs)
  // Uses WCAG AA contrast ratio (4.5:1) to ensure readability
  const legalTextColor = getAccessibleTextColor(textColor, bgColor);

  const css = `
/* Custom theme overrides - generated by ThemeContext */
:root.eb-custom-theme,
html.eb-custom-theme,
html.eb-custom-theme.ios,
html.eb-custom-theme.md,
.eb-custom-theme {
${cssLinesImportant}
  --eb-legal-text-color: ${legalTextColor} !important;
}

/* Override ion-content background */
.eb-custom-theme ion-content {
  --background: ${bgColor} !important;
  --ion-background-color: ${bgColor} !important;
  background: ${bgColor} !important;
}

/* Override ion-page background */
.eb-custom-theme ion-page,
.eb-custom-theme .ion-page {
  background: ${bgColor} !important;
}

/* Override toolbar and header */
.eb-custom-theme ion-toolbar,
.eb-custom-theme ion-header ion-toolbar,
.eb-custom-theme .eb-toolbar {
  --background: ${srfColor} !important;
  --ion-toolbar-background: ${srfColor} !important;
  --color: ${textColor} !important;
  background: ${srfColor} !important;
}

.eb-custom-theme ion-toolbar .toolbar-background,
.eb-custom-theme ion-toolbar::part(background) {
  background: ${srfColor} !important;
}

.eb-custom-theme ion-header {
  background: ${srfColor} !important;
}

.eb-custom-theme ion-header::after {
  background-image: none !important;
}

/* Toolbar - ensure primary color variables are available */
.eb-custom-theme ion-toolbar {
  --ion-color-primary: ${primaryColor} !important;
  --ion-color-primary-shade: ${ionicColorOverrides['--ion-color-primary-shade']} !important;
  --ion-color-primary-tint: ${ionicColorOverrides['--ion-color-primary-tint']} !important;
  --ion-color-primary-contrast: ${ionicColorOverrides['--ion-color-primary-contrast']} !important;
}

/* Toolbar buttons and icons - set custom properties for themed components */
.eb-custom-theme ion-toolbar ion-button,
.eb-custom-theme ion-toolbar ion-buttons ion-button {
  --color: ${primaryColor} !important;
}

.eb-custom-theme ion-toolbar ion-icon {
  color: ${primaryColor} !important;
  --ionicon-stroke-color: ${primaryColor} !important;
}

/* EBToolbar and calendar-navigation use custom properties that reference --ion-color-primary */
/* Since we set --ion-color-primary above, these components pick up the theme color automatically */
/* But we also explicitly set their custom properties for reliability */
.eb-custom-theme .eb-toolbar {
  --eb-toolbar-icon-color: ${primaryColor} !important;
}

/* Dialog headers use card background to be visually distinct from content */
.eb-custom-theme .standard-modal-layout .eb-toolbar {
  background: ${cardColor} !important;
}

.eb-custom-theme .calendar-navigation {
  --eb-nav-icon-color: ${primaryColor} !important;
  background: ${srfColor} !important;
}

/* Forecast period button in toolbar */
.eb-custom-theme .forecast-period-button .forecast-period-label {
  color: ${primaryColor} !important;
  border-color: ${primaryColor} !important;
}

/* Budget chip in app header - uses primary color with contrast text */
.eb-custom-theme .budget-chip {
  background: ${primaryColor} !important;
  color: ${ionicColorOverrides['--ion-color-primary-contrast']} !important;
}

.eb-custom-theme .budget-chip:hover {
  background: ${ionicColorOverrides['--ion-color-primary-shade']} !important;
}

/* IconButton icons outside of toolbar context */
.eb-custom-theme .eb-icon-button .eb-icon ion-icon {
  color: ${primaryColor} !important;
  --ionicon-stroke-color: ${primaryColor};
}

/* Override tab bar */
.eb-custom-theme ion-tab-bar {
  --background: ${srfColor} !important;
  --color: ${textColor} !important;
  --color-selected: ${primaryColor} !important;
}

.eb-custom-theme ion-tab-button {
  --color: ${textColor} !important;
  --color-selected: ${primaryColor} !important;
}

/* Tab button icons should inherit from tab button color, not use primary */
.eb-custom-theme ion-tab-button .eb-icon,
.eb-custom-theme ion-tab-button .eb-icon ion-icon,
.eb-custom-theme ion-tab-button .eb-icon svg {
  color: inherit !important;
}

/* Override buttons to use theme primary color */
.eb-custom-theme ion-button.ion-color-primary {
  --ion-color-base: ${primaryColor} !important;
  --ion-color-contrast: ${ionicColorOverrides['--ion-color-primary-contrast']} !important;
  --ion-color-shade: ${ionicColorOverrides['--ion-color-primary-shade']} !important;
  --ion-color-tint: ${ionicColorOverrides['--ion-color-primary-tint']} !important;
}

/* Outline buttons need border and text color */
.eb-custom-theme ion-button.ion-color-primary.button-outline {
  --border-color: ${primaryColor} !important;
  --color: ${primaryColor} !important;
}

/* Override checkboxes */
.eb-custom-theme ion-checkbox {
  --checkbox-background-checked: ${primaryColor} !important;
  --border-color-checked: ${primaryColor} !important;
  --checkmark-color: ${ionicColorOverrides['--ion-color-primary-contrast']} !important;
}

/* Override toggle switches */
/* Track uses 50% opacity of primary color for visibility */
.eb-custom-theme ion-toggle {
  --track-background-checked: color-mix(in srgb, ${primaryColor} 50%, transparent) !important;
  --handle-background-checked: ${primaryColor} !important;
}

/* Override segment buttons */
.eb-custom-theme ion-segment-button {
  --indicator-color: ${primaryColor} !important;
  --color-checked: ${primaryColor} !important;
}

/* Override cards */
.eb-custom-theme ion-card {
  --background: ${cardColor} !important;
  background: ${cardColor} !important;
}

/* Home page card headers should match toolbar background */
.eb-custom-theme .home-card ion-card-header {
  background: ${srfColor} !important;
}

/* Override items and lists */
.eb-custom-theme ion-item {
  --background: ${srfColor} !important;
  --color: ${textColor} !important;
  --border-color: ${borderColor} !important;
}

.eb-custom-theme ion-list {
  --ion-item-background: ${srfColor} !important;
  background: transparent !important;
}

/* Inputs - transparent to inherit parent background */
.eb-custom-theme ion-input,
.eb-custom-theme ion-textarea,
.eb-custom-theme ion-select {
  --background: transparent !important;
  background: transparent !important;
}

/* Item native element - transparent for proper theming */
.eb-custom-theme ion-item::part(native),
.eb-custom-theme ion-item .item-native {
  background: transparent !important;
}

/* Ensure modals and popovers also get theme colors */
html.eb-custom-theme ion-modal,
html.eb-custom-theme ion-popover,
html.eb-custom-theme ion-action-sheet,
html.eb-custom-theme ion-alert {
${cssLinesImportant}
  --background: ${bgColor} !important;
}

/* Modal content */
.eb-custom-theme ion-modal ion-content {
  --background: ${bgColor} !important;
}

/* Modal cards and items */
.eb-custom-theme ion-modal ion-card {
  --background: ${cardColor} !important;
  background: ${cardColor} !important;
}

.eb-custom-theme ion-modal ion-item {
  --background: ${srfColor} !important;
}

/* FullCalendar header overrides */
.eb-custom-theme .fc-col-header-cell,
.eb-custom-theme .fc-scrollgrid-section-header th,
.eb-custom-theme th.fc-col-header-cell,
html.eb-custom-theme .fc-col-header-cell {
  background-color: ${cardColor} !important;
}

.eb-custom-theme .fc-popover-header,
html.eb-custom-theme .fc-popover-header {
  background-color: ${cardColor} !important;
}

.eb-custom-theme .fc-list-day,
.eb-custom-theme .fc-list-day th,
html.eb-custom-theme .fc-list-day,
html.eb-custom-theme .fc-list-day th {
  background-color: ${cardColor} !important;
}
`;

  // Remove existing style element if present
  let styleElement = document.getElementById(THEME_STYLE_ID);
  if (!styleElement) {
    styleElement = document.createElement('style');
    styleElement.id = THEME_STYLE_ID;
    document.head.appendChild(styleElement);
  }
  styleElement.textContent = css;

  // Also set inline styles for immediate application
  for (const [key, value] of Object.entries(allProperties) as [
    string,
    string,
  ][]) {
    element.style.setProperty(key, value);
  }
  // Set legal text color for readable fonts mode
  element.style.setProperty('--eb-legal-text-color', legalTextColor);
}

/**
 * Remove theme CSS properties from a DOM element
 */
function removeThemeFromElement(
  element: HTMLElement,
  restoreDarkMode: boolean = false,
): void {
  const prefix = getThemeCssPrefix();
  const propsToRemove: string[] = [];

  for (let i = 0; i < element.style.length; i++) {
    const prop = element.style[i];
    if (
      prop.startsWith(prefix) ||
      prop.startsWith('--ion-color-') ||
      prop.startsWith('--ion-background') ||
      prop.startsWith('--ion-text') ||
      prop.startsWith('--ion-item') ||
      prop.startsWith('--ion-toolbar') ||
      prop.startsWith('--ion-card') ||
      prop.startsWith('--ion-tab') ||
      prop.startsWith('--ion-border') ||
      prop.startsWith('--ion-font') ||
      prop === '--eb-legal-text-color'
    ) {
      propsToRemove.push(prop);
    }
  }

  for (const prop of propsToRemove) {
    element.style.removeProperty(prop);
  }

  // Remove custom theme class and restore Ionic's dark palette if needed
  element.classList.remove('eb-custom-theme');
  if (restoreDarkMode) {
    element.classList.add('ion-palette-dark');
  }

  // Remove injected style element
  const styleElement = document.getElementById(THEME_STYLE_ID);
  if (styleElement) {
    styleElement.remove();
  }
}

/**
 * Hook to manage custom theme application to the DOM
 * Used internally by ThemeProvider
 *
 * Returns whether a custom theme variant is applied for the current mode, so
 * the caller can keep `ion-palette-dark` off IonApp and <html> while a custom
 * theme is active (see selectApplicableVariant).
 */
export function useThemeApplication(
  isDark: boolean,
  customTheme: CustomThemeState,
): boolean {
  const appliedThemeRef = useRef<string | null>(null);

  const applicableVariant = selectApplicableVariant(
    customTheme.themeData,
    isDark,
  );

  useEffect(() => {
    const rootElement = document.documentElement;

    if (applicableVariant) {
      applyThemeToElement(rootElement, applicableVariant);
      appliedThemeRef.current = customTheme.themeId;
      return;
    }

    if (customTheme.themeData) {
      // Theme data exists but the variant is incomplete
      // Schema simplified: themes are now colors + typography (fonts) + grid only
      const variant = isDark
        ? customTheme.themeData.dark
        : customTheme.themeData.light;
      const missing = ['colors', 'typography', 'grid'].filter(
        (prop) => !variant?.[prop as keyof typeof variant],
      );
      console.warn(
        '[ThemeContext] Theme variant missing properties:',
        missing,
        'Full variant:',
        variant,
      );
    }

    // Clear any previously applied theme (removed, or invalid for this mode)
    // and restore Ionic dark palette if in dark mode
    if (appliedThemeRef.current !== null) {
      removeThemeFromElement(rootElement, isDark);
      appliedThemeRef.current = null;
    }
  }, [isDark, customTheme.themeId, customTheme.themeData, applicableVariant]);

  // Cleanup on unmount - restore dark mode if needed
  useEffect(() => {
    return () => {
      if (appliedThemeRef.current !== null) {
        // Note: We don't know isDark state here, so just clean up without restoring
        removeThemeFromElement(document.documentElement, false);
      }
    };
  }, []);

  return applicableVariant !== null;
}
