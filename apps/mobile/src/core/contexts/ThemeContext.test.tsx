/**
 * ThemeContext tests
 *
 * Focus: the mutual exclusion between an applied custom theme and Ionic's
 * `ion-palette-dark` class. dark.class.css redefines every --ion-* variable
 * under that class, so if it coexists with an applied custom theme (on <html>
 * or on IonApp), Ionic's default dark palette overrides the theme for the
 * whole subtree and pages render half-themed (default blue primary on themed
 * backgrounds).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook } from '@testing-library/react';
import {
  selectApplicableVariant,
  appDarkModeClasses,
  suspendCustomTheme,
  useThemeApplication,
  type CustomThemeState,
} from './ThemeContext';
import type { ThemeData } from '@my-eb-app/shared/schemas/budget-tracker';

vi.mock('@/features/theming/utils/google-fonts-loader', () => ({
  loadGoogleFonts: vi.fn(),
}));

// Complete variant: every color generateIonicColorOverrides reads, plus
// typography and grid (the schema's required trio).
const completeVariant = {
  colors: {
    primary: '#FFC2D1',
    primaryContrast: '#5D4037',
    primaryShade: '#E0ABB7',
    primaryTint: '#FFDAE3',
    secondary: '#A5D6A7',
    secondaryContrast: '#1B5E20',
    tertiary: '#FFF59D',
    tertiaryContrast: '#5D4037',
    success: '#81C784',
    successContrast: '#1B5E20',
    warning: '#FFB74D',
    warningContrast: '#5D4037',
    danger: '#E57373',
    dangerContrast: '#FFFFFF',
    info: '#64B5F6',
    infoContrast: '#0D47A1',
    background: '#2C1E19',
    backgroundAlt: '#3A2A23',
    surface: '#483730',
    surfaceAlt: '#56443C',
    text: '#FDEEE7',
    textSecondary: '#D7C4BB',
    textMuted: '#A98F83',
    textInverse: '#2C1E19',
    border: '#5D4A41',
    borderLight: '#6E5A50',
    borderFocus: '#FFC2D1',
    disabled: '#7A6A62',
    disabledContrast: '#2C1E19',
    palette: ['#FFC2D1', '#A5D6A7'],
    income: '#81C784',
  },
  typography: { heading: 'system-ui', body: 'system-ui' },
  grid: { rowAlt: '#3A2A23', colAlt: '#3A2A23' },
};

// The real-world incomplete shape: a palette-only variant (no typography, no
// grid). Must never be applied.
const paletteOnlyVariant = {
  colors: { palette: ['#1e3a8a', '#3b82f6'] },
};

const completeTheme = {
  light: completeVariant,
  dark: completeVariant,
} as unknown as ThemeData;

const paletteOnlyTheme = {
  light: paletteOnlyVariant,
  dark: paletteOnlyVariant,
} as unknown as ThemeData;

function themeState(themeData: ThemeData | null): CustomThemeState {
  return { themeId: themeData ? 'theme-1' : null, themeData, isLoading: false };
}

function cleanupDom(): void {
  const root = document.documentElement;
  root.classList.remove('eb-custom-theme', 'ion-palette-dark');
  root.removeAttribute('style');
  document.getElementById('eb-custom-theme-styles')?.remove();
}

describe('selectApplicableVariant', () => {
  it('returns null when there is no theme data', () => {
    expect(selectApplicableVariant(null, true)).toBeNull();
    expect(selectApplicableVariant(null, false)).toBeNull();
  });

  it('returns the variant matching the mode when complete', () => {
    const data = {
      light: { ...completeVariant, name: 'light' },
      dark: { ...completeVariant, name: 'dark' },
    } as unknown as ThemeData;
    expect(selectApplicableVariant(data, false)).toBe(data.light);
    expect(selectApplicableVariant(data, true)).toBe(data.dark);
  });

  it('returns null for a palette-only variant (missing typography and grid)', () => {
    expect(selectApplicableVariant(paletteOnlyTheme, true)).toBeNull();
    expect(selectApplicableVariant(paletteOnlyTheme, false)).toBeNull();
  });

  it('returns null when only one required section is missing', () => {
    const missingGrid = {
      light: {
        colors: completeVariant.colors,
        typography: completeVariant.typography,
      },
      dark: {
        colors: completeVariant.colors,
        typography: completeVariant.typography,
      },
    } as unknown as ThemeData;
    expect(selectApplicableVariant(missingGrid, false)).toBeNull();
  });
});

describe('appDarkModeClasses', () => {
  it('returns no classes in light mode', () => {
    expect(appDarkModeClasses(false, false)).toEqual([]);
    expect(appDarkModeClasses(false, true)).toEqual([]);
  });

  it('includes ion-palette-dark in dark mode without a custom theme', () => {
    expect(appDarkModeClasses(true, false)).toEqual([
      'dark',
      'ion-palette-dark',
    ]);
  });

  it('excludes ion-palette-dark in dark mode while a custom theme is applied', () => {
    expect(appDarkModeClasses(true, true)).toEqual(['dark']);
  });
});

describe('useThemeApplication', () => {
  beforeEach(() => {
    cleanupDom();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    cleanupDom();
    vi.restoreAllMocks();
  });

  it('applies a complete theme: adds eb-custom-theme, strips ion-palette-dark, returns true', () => {
    document.documentElement.classList.add('ion-palette-dark');

    const { result } = renderHook(() =>
      useThemeApplication(true, themeState(completeTheme)),
    );

    expect(result.current).toBe(true);
    expect(document.documentElement.classList.contains('eb-custom-theme')).toBe(
      true,
    );
    expect(
      document.documentElement.classList.contains('ion-palette-dark'),
    ).toBe(false);
    expect(
      document.documentElement.style.getPropertyValue('--ion-color-primary'),
    ).toBe('#FFC2D1');
  });

  it('never applies a palette-only theme and returns false', () => {
    const { result } = renderHook(() =>
      useThemeApplication(true, themeState(paletteOnlyTheme)),
    );

    expect(result.current).toBe(false);
    expect(document.documentElement.classList.contains('eb-custom-theme')).toBe(
      false,
    );
  });

  it('restores ion-palette-dark when the theme becomes incomplete in dark mode', () => {
    const { result, rerender } = renderHook(
      ({ state }: { state: CustomThemeState }) =>
        useThemeApplication(true, state),
      { initialProps: { state: themeState(completeTheme) } },
    );
    expect(result.current).toBe(true);

    rerender({ state: themeState(paletteOnlyTheme) });

    expect(result.current).toBe(false);
    expect(document.documentElement.classList.contains('eb-custom-theme')).toBe(
      false,
    );
    expect(
      document.documentElement.classList.contains('ion-palette-dark'),
    ).toBe(true);
  });

  it('restores ion-palette-dark when the theme is cleared in dark mode', () => {
    const { result, rerender } = renderHook(
      ({ state }: { state: CustomThemeState }) =>
        useThemeApplication(true, state),
      { initialProps: { state: themeState(completeTheme) } },
    );
    expect(result.current).toBe(true);

    rerender({ state: themeState(null) });

    expect(result.current).toBe(false);
    expect(
      document.documentElement.classList.contains('ion-palette-dark'),
    ).toBe(true);
  });

  it('does not restore ion-palette-dark when the theme is cleared in light mode', () => {
    const { rerender } = renderHook(
      ({ state }: { state: CustomThemeState }) =>
        useThemeApplication(false, state),
      { initialProps: { state: themeState(completeTheme) } },
    );

    rerender({ state: themeState(null) });

    expect(
      document.documentElement.classList.contains('ion-palette-dark'),
    ).toBe(false);
  });
});

describe('suspendCustomTheme (login page)', () => {
  beforeEach(() => {
    cleanupDom();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    cleanupDom();
    vi.restoreAllMocks();
  });

  function applyFakeTheme(): void {
    const root = document.documentElement;
    root.classList.add('eb-custom-theme');
    root.style.setProperty('--ion-color-primary', '#FFC2D1');
    const styleEl = document.createElement('style');
    styleEl.id = 'eb-custom-theme-styles';
    styleEl.textContent = '/* theme */';
    document.head.appendChild(styleEl);
  }

  it('restores the dark palette while a custom theme is suspended in dark mode (D-036)', () => {
    applyFakeTheme();

    const restore = suspendCustomTheme(true);

    const root = document.documentElement;
    expect(root.classList.contains('eb-custom-theme')).toBe(false);
    expect(root.classList.contains('ion-palette-dark')).toBe(true);
    expect(root.style.getPropertyValue('--ion-color-primary')).toBe('');
    expect(document.getElementById('eb-custom-theme-styles')).toBeNull();

    restore();

    expect(root.classList.contains('eb-custom-theme')).toBe(true);
    expect(root.classList.contains('ion-palette-dark')).toBe(false);
    expect(root.style.getPropertyValue('--ion-color-primary')).toBe('#FFC2D1');
    expect(document.getElementById('eb-custom-theme-styles')?.textContent).toBe(
      '/* theme */',
    );
  });

  it('does not add the dark palette in light mode', () => {
    applyFakeTheme();
    suspendCustomTheme(false);
    expect(
      document.documentElement.classList.contains('ion-palette-dark'),
    ).toBe(false);
  });

  it('leaves the palette class alone when no custom theme was applied', () => {
    document.documentElement.classList.add('ion-palette-dark');
    const restore = suspendCustomTheme(true);
    expect(
      document.documentElement.classList.contains('ion-palette-dark'),
    ).toBe(true);
    restore();
    expect(
      document.documentElement.classList.contains('ion-palette-dark'),
    ).toBe(true);
  });
});
