/**
 * Theme CSS Utils Tests
 *
 * Tests for theme-to-CSS conversion utilities, including typography size/weight support.
 */

import { describe, it, expect } from 'bun:test';
import {
  themeVariantToCssProperties,
  generateThemeCss,
} from './theme-css.utils';
import type { ThemeVariant } from '../schemas/budget-tracker/theme.schema';

// Minimal valid theme variant for testing
const createTestThemeVariant = (
  overrides: Partial<ThemeVariant> = {},
): ThemeVariant => ({
  colors: {
    primary: '#007bff',
    primaryContrast: '#ffffff',
    primaryShade: '#0056b3',
    primaryTint: '#4dabf7',
    secondary: '#6c757d',
    secondaryContrast: '#ffffff',
    tertiary: '#17a2b8',
    tertiaryContrast: '#ffffff',
    success: '#28a745',
    successContrast: '#ffffff',
    warning: '#ffc107',
    warningContrast: '#000000',
    danger: '#dc3545',
    dangerContrast: '#ffffff',
    info: '#17a2b8',
    infoContrast: '#ffffff',
    background: '#ffffff',
    backgroundAlt: '#f8f9fa',
    surface: '#ffffff',
    surfaceAlt: '#f1f3f5',
    text: '#212529',
    textSecondary: '#6c757d',
    textMuted: '#adb5bd',
    textInverse: '#ffffff',
    border: '#dee2e6',
    borderLight: '#e9ecef',
    borderFocus: '#80bdff',
  },
  typography: {
    heading: 'system-ui',
    body: 'system-ui',
    ...overrides.typography,
  },
  grid: {
    rowAlt: '#f8f9fa',
    colAlt: '#f1f3f5',
  },
  ...overrides,
});

describe('theme-css.utils', () => {
  describe('themeVariantToCssProperties', () => {
    it('should generate typography CSS variables with default size/weight', () => {
      const variant = createTestThemeVariant();
      const css = themeVariantToCssProperties(variant);

      // Check font family variables
      expect(css['--eb-theme-font-heading']).toContain('system-ui');
      expect(css['--eb-theme-font-body']).toContain('system-ui');

      // Check default size (100% = 1)
      expect(css['--eb-theme-font-heading-size']).toBe('1');
      expect(css['--eb-theme-font-body-size']).toBe('1');

      // Check default weight (400)
      expect(css['--eb-theme-font-heading-weight']).toBe('400');
      expect(css['--eb-theme-font-body-weight']).toBe('400');
    });

    it('should generate typography CSS variables with custom size', () => {
      const variant = createTestThemeVariant({
        typography: {
          heading: 'Roboto',
          body: 'Open Sans',
          headingSize: 110,
          bodySize: 90,
        },
      });
      const css = themeVariantToCssProperties(variant);

      // Check size converted to decimal multiplier
      expect(css['--eb-theme-font-heading-size']).toBe('1.1');
      expect(css['--eb-theme-font-body-size']).toBe('0.9');
    });

    it('should generate typography CSS variables with custom weight', () => {
      const variant = createTestThemeVariant({
        typography: {
          heading: 'Roboto',
          body: 'Open Sans',
          headingWeight: 700,
          bodyWeight: 300,
        },
      });
      const css = themeVariantToCssProperties(variant);

      // Check weight values
      expect(css['--eb-theme-font-heading-weight']).toBe('700');
      expect(css['--eb-theme-font-body-weight']).toBe('300');
    });

    it('should generate typography CSS variables with all custom values', () => {
      const variant = createTestThemeVariant({
        typography: {
          heading: 'Playfair Display',
          body: 'Lato',
          headingSize: 125,
          headingWeight: 600,
          bodySize: 75,
          bodyWeight: 500,
        },
      });
      const css = themeVariantToCssProperties(variant);

      // Check all typography variables
      expect(css['--eb-theme-font-heading']).toContain('Playfair Display');
      expect(css['--eb-theme-font-body']).toContain('Lato');
      expect(css['--eb-theme-font-heading-size']).toBe('1.25');
      expect(css['--eb-theme-font-body-size']).toBe('0.75');
      expect(css['--eb-theme-font-heading-weight']).toBe('600');
      expect(css['--eb-theme-font-body-weight']).toBe('500');
    });

    it('should handle Google Fonts with proper fallback stack', () => {
      const variant = createTestThemeVariant({
        typography: {
          heading: 'Dancing Script',
          body: 'Montserrat',
        },
      });
      const css = themeVariantToCssProperties(variant);

      // Google fonts should have fallback stack
      expect(css['--eb-theme-font-heading']).toBe(
        '"Dancing Script", system-ui, sans-serif',
      );
      expect(css['--eb-theme-font-body']).toBe(
        '"Montserrat", system-ui, sans-serif',
      );
    });

    it('should handle system fonts with proper fallback stack', () => {
      const variant = createTestThemeVariant({
        typography: {
          heading: 'system-ui',
          body: 'Georgia',
        },
      });
      const css = themeVariantToCssProperties(variant);

      // System fonts should have their own fallback stacks
      expect(css['--eb-theme-font-heading']).toContain('system-ui');
      expect(css['--eb-theme-font-heading']).toContain('BlinkMacSystemFont');
      expect(css['--eb-theme-font-body']).toContain('Georgia');
      expect(css['--eb-theme-font-body']).toContain('Times New Roman');
    });
  });

  describe('generateThemeCss', () => {
    it('should generate valid CSS rule with typography variables', () => {
      const variant = createTestThemeVariant({
        typography: {
          heading: 'Roboto',
          body: 'Lato',
          headingSize: 110,
          headingWeight: 500,
        },
      });
      const css = generateThemeCss(variant, '.test-selector');

      // Should contain the selector
      expect(css).toContain('.test-selector');

      // Should contain typography variables
      expect(css).toContain('--eb-theme-font-heading');
      expect(css).toContain('--eb-theme-font-heading-size: 1.1');
      expect(css).toContain('--eb-theme-font-heading-weight: 500');
    });
  });
});
